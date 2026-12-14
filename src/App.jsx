import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Wallet, CreditCard, TrendingDown, Plus, Trash2, Edit2, LogOut, Shield, Eye, Check, X,
  ChevronDown, ChevronLeft, ChevronRight, Home, ShoppingBag, Calendar, FileText, Lock,
  CheckSquare, Square, AlertCircle, Upload, Users
} from 'lucide-react';
import {
  signInWithPopup, signInWithRedirect, getRedirectResult, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, updateProfile,
  updatePassword, reauthenticateWithCredential, reauthenticateWithPopup, linkWithCredential,
  EmailAuthProvider, onAuthStateChanged, signOut, deleteUser
} from 'firebase/auth';
import {
  doc, getDoc, setDoc, getDocs, updateDoc, deleteDoc, collection, serverTimestamp
} from 'firebase/firestore';
import { auth, db, googleProvider, isFirebaseConfigured } from './firebase';
import {
  DEFAULT_CATEGORIES, MAX_INSTALLMENTS_FORM, formatInputCurrency, centsToMasked, parseMaskedToCents,
  formatBRL, maskedPreview, clampDay, ym, addMonths, diffMonths, isValidMonth, monthLabel, monthShort, parseLocalDate,
  todayISO, firstInvoiceMonth, summarize, emptyFinance, sanitizeFinance, migrateLegacy,
  parseInvoiceText, invoiceStartMonth, availableLimitCents, creditLimitError, spendingByCategory, monthlyTotals,
  isAllowedEmailDomain
} from './lib/finance';
import { extractPdfText } from './lib/pdf';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './components/ui/dialog';

// ==========================================
// CONSTANTES E UTILITÁRIOS DE INTERFACE
// ==========================================
const IDLE_LIMIT_MS = 30 * 60 * 1000; // logout automático após 30 min sem uso
const IDLE_WARN_MS = 60 * 1000; // aviso 1 min antes

// Verificação de e-mail: contas criadas com e-mail/senha a partir desta data
// precisam verificar o e-mail (link do Firebase) antes de entrar no painel.
// Contas criadas antes continuam entrando normalmente.
const EMAIL_VERIFICATION_ENFORCED_FROM_MS = Date.parse('2026-12-09T17:00:00Z');

// Primeiro login com Google: por 10 minutos após a criação da conta,
// mostra o card para definir uma senha antes do painel.
const FIRST_PASSWORD_WINDOW_MS = 10 * 60 * 1000;

const INPUT =
  'w-full bg-[#090d16] border border-slate-800 focus:border-emerald-500 rounded-xl px-3.5 py-2 text-base sm:text-xs text-white outline-none disabled:opacity-50';
const PANEL = 'bg-[#0f172a] border border-slate-800/90 rounded-2xl p-5 shadow-lg';
const PAYMENT_METHODS = [
  { id: 'pix', label: 'Pix' },
  { id: 'debit', label: 'Débito' },
  { id: 'credit', label: 'Crédito' }
];

const AUTH_ERRORS = {
  'auth/invalid-credential': 'E-mail ou senha incorretos.',
  'auth/wrong-password': 'E-mail ou senha incorretos.',
  'auth/user-not-found': 'E-mail ou senha incorretos.',
  'auth/invalid-email': 'E-mail inválido.',
  'auth/missing-password': 'Digite a senha.',
  'auth/email-already-in-use':
    'Este e-mail já tem cadastro. Entre com a senha, com o Google, ou use "Esqueci minha senha".',
  'auth/weak-password': 'A senha deve ter pelo menos 6 caracteres.',
  'auth/too-many-requests': 'Muitas tentativas. Aguarde alguns minutos e tente de novo.',
  'auth/user-disabled': 'Esta conta foi desativada.',
  'auth/network-request-failed': 'Falha de rede. Verifique sua conexão.',
  'auth/unauthorized-domain':
    'Domínio não autorizado. Adicione este domínio em Firebase → Authentication → Settings → Authorized domains.',
  'auth/operation-not-allowed':
    'Este método de login não está ativado. Ative em Firebase → Authentication → Sign-in method.',
  'auth/popup-blocked': 'O navegador bloqueou a janela do Google. Libere pop-ups e tente de novo.',
  'auth/invalid-api-key': 'Chave de API do Firebase inválida. Confira o arquivo .env.',
  'auth/requires-recent-login': 'Por segurança, entre novamente e repita a operação.',
  'auth/credential-already-in-use': 'Esta credencial já está em uso por outra conta.',
  'auth/provider-already-linked': 'Esta conta já possui senha. Use "Alterar senha".',
  'auth/account-exists-with-different-credential':
    'Já existe uma conta com este e-mail usando outro método de login.'
};
const authErrorMessage = (err) =>
  AUTH_ERRORS[err?.code] || `Erro inesperado (${err?.code || err?.message || 'desconhecido'}).`;

const newId = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

// Cria/atualiza o perfil em users/{uid} e descobre se o usuário é admin (admins/{uid})
async function ensureProfile(fbUser, preferredName) {
  const email = (fbUser.email || '').toLowerCase();
  const fallbackName = preferredName || fbUser.displayName || email.split('@')[0] || 'Usuário';
  const ref = doc(db, 'users', fbUser.uid);
  const snap = await getDoc(ref);
  let name = fallbackName;
  if (snap.exists()) {
    name = snap.data().name || fallbackName;
    await updateDoc(ref, { lastLoginAt: serverTimestamp() });
  } else {
    await setDoc(ref, { email, name, createdAt: serverTimestamp(), lastLoginAt: serverTimestamp() });
  }
  let isAdmin = false;
  try {
    isAdmin = (await getDoc(doc(db, 'admins', fbUser.uid))).exists();
  } catch (_) {}
  return { name, isAdmin };
}

// Dados da versão antiga ficavam só neste navegador: importa uma única vez
function readLegacyLocal(email, uid) {
  try {
    if (!email || localStorage.getItem(`cf_migrated_${uid}`)) return null;
    const raw = localStorage.getItem(`cf_data_v5_${email.toLowerCase()}`);
    if (!raw) return null;
    return migrateLegacy(JSON.parse(raw), ym());
  } catch (_) {
    return null;
  }
}

function Modal({ onClose, children, maxW = 'max-w-md', border = 'border-slate-700' }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxW} max-h-[92dvh] overflow-y-auto bg-[#0f172a] border ${border} rounded-2xl p-6 shadow-2xl`}
      >
        {children}
      </div>
    </div>
  );
}

function Screen({ children }) {
  return (
    <div className="min-h-[100dvh] w-full max-w-[100vw] overflow-x-clip bg-[#070b14] text-slate-100 flex items-center justify-center p-4">
      {children}
    </div>
  );
}

const GoogleIcon = () => (
  <svg className="w-4 h-4" viewBox="0 0 24 24">
    <path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.7l3.1-3.1C17.3 1.8 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.8C6.2 7.2 8.9 5 12 5z" />
    <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.6l3.7 2.9c2.2-2 3.7-5 3.7-8.7z" />
    <path fill="#FBBC05" d="M5.3 14.8c-.2-.8-.4-1.6-.4-2.5s.2-1.7.4-2.5L1.6 7C.6 9 0 11.2 0 13.5s.6 4.5 1.6 6.5l3.7-2.9z" />
    <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.8-2.1-6.7-5l-3.7 2.8C3.5 21.4 7.4 24 12 24z" />
  </svg>
);

export default function App() {
  const nowMonth = ym();

  // ==========================================
  // FAVICON, THEME-COLOR E FUNDO ESCURO NO CELULAR
  // ==========================================
  useEffect(() => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2" fill="#064e3b"/><path d="M16 12h.01" stroke="#34d399" stroke-width="3"/><path d="M2 10h20"/></svg>`;
    let link = document.querySelector("link[rel~='icon']");
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    document.title = 'Controle Financeiro';

    const setMeta = (name, content) => {
      let m = document.querySelector(`meta[name='${name}']`);
      if (!m) {
        m = document.createElement('meta');
        m.name = name;
        document.head.appendChild(m);
      }
      m.content = content;
    };
    setMeta('theme-color', '#070b14');
    setMeta('apple-mobile-web-app-status-bar-style', 'black-translucent');
    setMeta('viewport', 'width=device-width, initial-scale=1.0, viewport-fit=cover');

    let style = document.getElementById('cf-global-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'cf-global-style';
      document.head.appendChild(style);
    }
    style.innerHTML = `
      html, body, #root { background-color:#070b14 !important; color:#f1f5f9; margin:0; padding:0; color-scheme:dark; }
      body { -webkit-tap-highlight-color:transparent; }
    `;
  }, []);

  // ==========================================
  // AUTENTICAÇÃO (Firebase Auth é a única fonte de verdade)
  // ==========================================
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState(null); // { uid, email, name, isAdmin, hasPassword }
  const [authMode, setAuthMode] = useState('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authInfo, setAuthInfo] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyCooldown, setVerifyCooldown] = useState(0);
  const verifyTimerRef = useRef(null);
  const pendingNameRef = useRef('');

  useEffect(() => {
    if (!isFirebaseConfigured) {
      setAuthReady(true);
      return undefined;
    }
    getRedirectResult(auth).catch((err) => setAuthError(authErrorMessage(err)));

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setUser(null);
        setAuthReady(true);
        return;
      }
      const base = {
        uid: fbUser.uid,
        email: (fbUser.email || '').toLowerCase(),
        name: fbUser.displayName || (fbUser.email || '').split('@')[0] || 'Usuário',
        isAdmin: false,
        hasPassword: fbUser.providerData.some((p) => p.providerId === 'password'),
        hasGoogle: fbUser.providerData.some((p) => p.providerId === 'google.com'),
        emailVerified: fbUser.emailVerified,
        createdAtMs: Date.parse(fbUser.metadata?.creationTime || '') || 0
      };
      try {
        const profile = await ensureProfile(fbUser, pendingNameRef.current);
        base.name = profile.name;
        base.isAdmin = profile.isAdmin;
      } catch (err) {
        console.error('Erro ao carregar perfil:', err);
        setAuthError('Não foi possível carregar seu perfil. Verifique se as regras do Firestore foram publicadas.');
      }
      setUser(base);
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthInfo('');
    const email = authEmail.trim().toLowerCase();
    if (!email || !authPassword) {
      setAuthError('Preencha seu e-mail e senha.');
      return;
    }
    setAuthBusy(true);
    try {
      await signInWithEmailAndPassword(auth, email, authPassword);
      setAuthPassword('');
    } catch (err) {
      setAuthError(authErrorMessage(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthInfo('');
    const email = authEmail.trim().toLowerCase();
    const name = authName.trim();
    if (!name || !email || !authPassword) {
      setAuthError('Preencha nome, e-mail e senha para criar sua conta.');
      return;
    }
    if (authPassword.length < 6) {
      setAuthError('A senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (!isAllowedEmailDomain(email)) {
      setAuthError('Use um e-mail válido do Gmail, Outlook, Hotmail, Yahoo, iCloud ou outro provedor conhecido.');
      return;
    }
    setAuthBusy(true);
    try {
      pendingNameRef.current = name;
      const cred = await createUserWithEmailAndPassword(auth, email, authPassword);
      try {
        await updateProfile(cred.user, { displayName: name });
        await sendEmailVerification(cred.user);
        setAuthInfo('Enviamos um link de verificação para o seu e-mail. Confira também o spam.');
      } catch (err) {
        setAuthError(authErrorMessage(err));
      }
      setAuthPassword('');
    } catch (err) {
      pendingNameRef.current = '';
      setAuthError(authErrorMessage(err));
    } finally {
      setAuthBusy(false);
    }
  };

  // ==========================================
  // VERIFICAÇÃO DE E-MAIL (link do Firebase)
  // ==========================================
  const handleAlreadyVerified = async () => {
    setAuthError('');
    setAuthInfo('');
    setVerifyBusy(true);
    try {
      const fbUser = auth.currentUser;
      if (!fbUser) return;
      await fbUser.reload();
      if (fbUser.emailVerified) {
        setUser((u) => (u ? { ...u, emailVerified: true } : u));
      } else {
        setAuthError('Ainda não confirmamos a verificação. Clique no link enviado para o seu e-mail e tente de novo.');
      }
    } catch (err) {
      setAuthError(authErrorMessage(err));
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleResendVerification = async () => {
    if (verifyCooldown > 0 || verifyBusy) return;
    setAuthError('');
    setAuthInfo('');
    setVerifyBusy(true);
    try {
      const fbUser = auth.currentUser;
      if (!fbUser) return;
      await sendEmailVerification(fbUser);
      setAuthInfo('Link de verificação reenviado. Confira seu e-mail (e o spam).');
      setVerifyCooldown(60);
      if (verifyTimerRef.current) clearInterval(verifyTimerRef.current);
      verifyTimerRef.current = setInterval(() => {
        setVerifyCooldown((c) => {
          if (c <= 1) {
            clearInterval(verifyTimerRef.current);
            return 0;
          }
          return c - 1;
        });
      }, 1000);
    } catch (err) {
      setAuthError(authErrorMessage(err));
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleGoogle = async () => {
    if (authBusy) return;
    setAuthError('');
    setAuthInfo('');
    setAuthBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error('[Google Login]', err?.code, err?.message);
      if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') {
        // usuário fechou a janela: nada a mostrar
      } else if (err?.code === 'auth/popup-blocked') {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          setAuthError(authErrorMessage(redirectErr));
        }
      } else {
        setAuthError(authErrorMessage(err));
      }
    } finally {
      setAuthBusy(false);
    }
  };

  // Tela própria de recuperação de senha (tela "reset"): e-mail + envio do link.
  const handleResetPassword = async (e) => {
    if (e) e.preventDefault();
    setAuthError('');
    setAuthInfo('');
    const email = authEmail.trim().toLowerCase();
    if (!email) {
      setAuthError('Digite seu e-mail para receber o link de redefinição.');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (err) {
      if (err?.code === 'auth/invalid-email' || err?.code === 'auth/network-request-failed') {
        setAuthError(authErrorMessage(err));
        return;
      }
    }
    // Mesma resposta exista a conta ou não (não revela quais e-mails têm cadastro)
    setAuthInfo('Se existir uma conta com este e-mail, enviamos um link para redefinir a senha. Confira também o spam.');
  };

  // ==========================================
  // ESTADO DA INTERFACE
  // ==========================================
  const [viewMode, setViewMode] = useState('preview'); // 'preview' | 'admin'
  const [viewUid, setViewUid] = useState(null); // admin vendo dados de outro usuário (somente leitura)
  const [viewMonth, setViewMonth] = useState(ym());
  const [confirm, setConfirm] = useState(null); // { title, message, confirmLabel, onConfirm, onCancel? }
  const [idleWarning, setIdleWarning] = useState(false);

  // ==========================================
  // DADOS FINANCEIROS (Firestore: finance/{uid})
  // ==========================================
  const [finance, setFinance] = useState(emptyFinance());
  const [financeOwner, setFinanceOwner] = useState(null); // uid dono dos dados que estão na tela
  const [loadState, setLoadState] = useState('idle'); // idle | loading | ready | error
  const [loadError, setLoadError] = useState('');
  const [loadTick, setLoadTick] = useState(0);
  const [saveStatus, setSaveStatus] = useState('idle'); // idle | saving | saved | error
  const [migrationNotice, setMigrationNotice] = useState(false);
  const dirtyRef = useRef(false);

  const readOnly = Boolean(user && viewUid && viewUid !== user.uid);
  const targetUid = user ? viewUid || user.uid : null;

  // Toda alteração passa por aqui (bloqueada no modo somente leitura)
  const update = (fn) => {
    if (readOnly) return;
    dirtyRef.current = true;
    setFinance((prev) => fn(prev));
  };

  // Carrega os dados do usuário (sempre começa vazio; conta nova = tudo zerado)
  useEffect(() => {
    if (!targetUid) {
      setFinance(emptyFinance());
      setFinanceOwner(null);
      setLoadState('idle');
      return undefined;
    }
    let cancelled = false;
    (async () => {
      setLoadState('loading');
      setLoadError('');
      setFinanceOwner(null);
      setFinance(emptyFinance());
      try {
        const snap = await getDoc(doc(db, 'finance', targetUid));
        if (cancelled) return;
        let data = emptyFinance();
        let imported = false;
        if (snap.exists()) {
          data = sanitizeFinance(snap.data());
        } else if (user && targetUid === user.uid) {
          const legacy = readLegacyLocal(user.email, user.uid);
          if (legacy) {
            data = legacy;
            imported = true;
          }
        }
        dirtyRef.current = imported;
        setFinance(data);
        setFinanceOwner(targetUid);
        setViewMonth(ym());
        setMigrationNotice(imported);
        setLoadState('ready');
      } catch (err) {
        if (cancelled) return;
        console.error('Erro ao carregar dados:', err);
        setLoadError(
          err?.code === 'permission-denied'
            ? 'Sem permissão para ler os dados. Publique as regras do Firestore (arquivo firestore.rules).'
            : 'Não foi possível carregar seus dados. Verifique a conexão e tente de novo.'
        );
        setLoadState('error');
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUid, loadTick]);

  // Salva no Firestore (com pequena espera para agrupar várias alterações)
  useEffect(() => {
    if (!user || readOnly || financeOwner !== user.uid || !dirtyRef.current) return undefined;
    setSaveStatus('saving');
    const timer = setTimeout(async () => {
      try {
        await setDoc(doc(db, 'finance', user.uid), { ...finance, updatedAt: serverTimestamp() });
        dirtyRef.current = false;
        setSaveStatus('saved');
        try {
          localStorage.setItem(`cf_migrated_${user.uid}`, '1');
        } catch (_) {}
      } catch (err) {
        console.error('Erro ao salvar:', err);
        setSaveStatus('error');
      }
    }, 800);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finance]);

  const retrySave = () => {
    dirtyRef.current = true;
    setFinance((f) => ({ ...f }));
  };

  // Avisa se tentar fechar a aba com alteração ainda não salva
  useEffect(() => {
    const handler = (e) => {
      if (saveStatus === 'saving' || saveStatus === 'error') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [saveStatus]);

  // ==========================================
  // LOGOUT E INATIVIDADE
  // ==========================================
  const handleLogout = async (message = '') => {
    try {
      await signOut(auth);
    } catch (_) {}
    pendingNameRef.current = '';
    dirtyRef.current = false;
    setViewUid(null);
    setViewMode('preview');
    setAuthEmail('');
    setAuthPassword('');
    setAuthName('');
    setAuthInfo('');
    setAuthError(typeof message === 'string' ? message : '');
    setShowPassword(false);
    setIdleWarning(false);
    setSaveStatus('idle');
  };

  useEffect(() => {
    if (!user) return undefined;
    let warnTimer;
    let outTimer;
    const reset = () => {
      setIdleWarning(false);
      clearTimeout(warnTimer);
      clearTimeout(outTimer);
      warnTimer = setTimeout(() => setIdleWarning(true), IDLE_LIMIT_MS - IDLE_WARN_MS);
      outTimer = setTimeout(() => handleLogout('Sessão encerrada por inatividade.'), IDLE_LIMIT_MS);
    };
    const events = ['mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    reset();
    events.forEach((evt) => window.addEventListener(evt, reset, { passive: true }));
    return () => {
      clearTimeout(warnTimer);
      clearTimeout(outTimer);
      events.forEach((evt) => window.removeEventListener(evt, reset));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  // ==========================================
  // ALTERAR / DEFINIR SENHA
  // ==========================================
  const [showPassword, setShowPassword] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [pwMsg, setPwMsg] = useState({ type: '', text: '' });
  const [pwBusy, setPwBusy] = useState(false);

  const openPasswordModal = () => {
    setPw({ current: '', next: '', confirm: '' });
    setPwMsg({ type: '', text: '' });
    setShowPassword(true);
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPwMsg({ type: '', text: '' });
    const fbUser = auth.currentUser;
    if (!fbUser || pwBusy) return;
    const fail = (text) => setPwMsg({ type: 'error', text });

    if (user.hasPassword && !pw.current) return fail('Digite sua senha atual.');
    if (pw.next.length < 6) return fail('A nova senha deve ter pelo menos 6 caracteres.');
    if (pw.next !== pw.confirm) return fail('A confirmação de senha não confere.');
    if (user.hasPassword && pw.next === pw.current) return fail('A nova senha deve ser diferente da atual.');

    setPwBusy(true);
    try {
      if (user.hasPassword) {
        await reauthenticateWithCredential(fbUser, EmailAuthProvider.credential(fbUser.email, pw.current));
        await updatePassword(fbUser, pw.next);
      } else {
        // Conta criada só com Google: confirma a identidade e vincula uma senha
        await reauthenticateWithPopup(fbUser, googleProvider);
        await linkWithCredential(fbUser, EmailAuthProvider.credential(fbUser.email, pw.next));
        setUser((u) => ({ ...u, hasPassword: true }));
      }
      setPw({ current: '', next: '', confirm: '' });
      setPwMsg({ type: 'success', text: 'Senha atualizada com sucesso.' });
    } catch (err) {
      fail(authErrorMessage(err));
    } finally {
      setPwBusy(false);
    }
  };

  // ==========================================
  // DEFINIR SENHA NO PRIMEIRO LOGIN COM GOOGLE
  // ==========================================
  // Conta nova criada com Google (sem senha): mostra um card antes do painel
  // pedindo para criar a senha, para a pessoa também poder entrar com
  // e-mail e senha sem precisar do pop-up do Google toda vez.
  const [firstPw, setFirstPw] = useState({ next: '', confirm: '' });
  const [firstPwMsg, setFirstPwMsg] = useState({ type: '', text: '' });
  const [firstPwBusy, setFirstPwBusy] = useState(false);
  const [firstPwDismissed, setFirstPwDismissed] = useState(false);

  const handleFirstPassword = async (e) => {
    e.preventDefault();
    setFirstPwMsg({ type: '', text: '' });
    const fbUser = auth.currentUser;
    if (!fbUser || firstPwBusy) return;
    const fail = (text) => setFirstPwMsg({ type: 'error', text });

    if (firstPw.next.length < 6) return fail('A nova senha deve ter pelo menos 6 caracteres.');
    if (firstPw.next !== firstPw.confirm) return fail('A confirmação de senha não confere.');

    setFirstPwBusy(true);
    try {
      // O login com Google acabou de acontecer, então a autenticação está
      // recente e o vínculo direto quase sempre funciona sem pop-up extra.
      try {
        await linkWithCredential(fbUser, EmailAuthProvider.credential(fbUser.email, firstPw.next));
      } catch (err) {
        if (err?.code !== 'auth/requires-recent-login') throw err;
        // Sessão não está recente: confirma a identidade no Google e tenta de novo.
        await reauthenticateWithPopup(fbUser, googleProvider);
        await linkWithCredential(fbUser, EmailAuthProvider.credential(fbUser.email, firstPw.next));
      }
      setFirstPw({ next: '', confirm: '' });
      // hasPassword true faz o card sumir e o painel aparecer.
      setUser((u) => ({ ...u, hasPassword: true }));
    } catch (err) {
      fail(authErrorMessage(err));
    } finally {
      setFirstPwBusy(false);
    }
  };

  // ==========================================
  // EXCLUIR CONTA (login + dados financeiros)
  // ==========================================
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [delPw, setDelPw] = useState('');
  const [delMsg, setDelMsg] = useState({ type: '', text: '' });
  const [delBusy, setDelBusy] = useState(false);

  const openDeleteAccount = () => {
    setDelPw('');
    setDelMsg({ type: '', text: '' });
    setShowDeleteAccount(true);
  };

  const handleDeleteAccount = async (e) => {
    e.preventDefault();
    const fbUser = auth.currentUser;
    if (!fbUser || delBusy) return;
    setDelMsg({ type: '', text: '' });
    if (user.hasPassword && !delPw) {
      setDelMsg({ type: 'error', text: 'Digite sua senha atual para confirmar a exclusão.' });
      return;
    }
    setDelBusy(true);
    try {
      // O Firebase exige login recente para excluir a conta: confirma a identidade.
      if (user.hasPassword) {
        await reauthenticateWithCredential(fbUser, EmailAuthProvider.credential(fbUser.email, delPw));
      } else {
        await reauthenticateWithPopup(fbUser, googleProvider);
      }
      // Zera os dados (gravação permitida ao dono) e tenta apagar os documentos
      // (apagar o documento exige as regras atualizadas publicadas — ver firestore.rules).
      try {
        await setDoc(doc(db, 'finance', fbUser.uid), { ...emptyFinance(), updatedAt: serverTimestamp() });
      } catch (_) {}
      try {
        await deleteDoc(doc(db, 'finance', fbUser.uid));
      } catch (_) {}
      try {
        await deleteDoc(doc(db, 'users', fbUser.uid));
      } catch (_) {}
      try {
        localStorage.removeItem(`cf_migrated_${fbUser.uid}`);
      } catch (_) {}
      await deleteUser(fbUser);
      dirtyRef.current = false;
      setShowDeleteAccount(false);
      setShowPassword(false);
      await handleLogout();
      setAuthInfo('Conta excluída. Seus dados foram apagados.');
    } catch (err) {
      setDelMsg({ type: 'error', text: authErrorMessage(err) });
    } finally {
      setDelBusy(false);
    }
  };

  // ==========================================
  // PAINEL ADMIN (papel vem de admins/{uid} no Firestore, validado pelas regras)
  // ==========================================
  const [adminUsers, setAdminUsers] = useState([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminFeedback, setAdminFeedback] = useState('');
  const [adminEditUid, setAdminEditUid] = useState(null);
  const [adminEditName, setAdminEditName] = useState('');

  const flashAdmin = (msg) => {
    setAdminFeedback(msg);
    setTimeout(() => setAdminFeedback(''), 5000);
  };

  const loadAdminUsers = async () => {
    setAdminLoading(true);
    try {
      const snap = await getDocs(collection(db, 'users'));
      setAdminUsers(
        snap.docs
          .map((d) => ({ uid: d.id, ...d.data() }))
          .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR'))
      );
    } catch (err) {
      console.error(err);
      flashAdmin('Não foi possível listar os usuários (confira as regras do Firestore).');
    } finally {
      setAdminLoading(false);
    }
  };

  useEffect(() => {
    if (user?.isAdmin && viewMode === 'admin') loadAdminUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.isAdmin, viewMode]);

  const handleAdminSaveName = async (uid) => {
    const name = adminEditName.trim();
    if (!name) return;
    try {
      await updateDoc(doc(db, 'users', uid), { name });
      setAdminUsers((list) => list.map((u) => (u.uid === uid ? { ...u, name } : u)));
      if (user.uid === uid) setUser((u) => ({ ...u, name }));
      setAdminEditUid(null);
      flashAdmin('Nome atualizado.');
    } catch (err) {
      console.error(err);
      flashAdmin('Não foi possível atualizar o nome.');
    }
  };

  const askAdminDelete = (target) => {
    setConfirm({
      title: 'Apagar dados do usuário',
      message: `Isso apaga o perfil e todos os dados financeiros de ${target.name} (${target.email}). A conta de login continua existindo no Firebase Authentication: para removê-la de vez, exclua o usuário em Authentication, no Console do Firebase.`,
      confirmLabel: 'Apagar dados',
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'finance', target.uid));
          await deleteDoc(doc(db, 'users', target.uid));
          setAdminUsers((list) => list.filter((u) => u.uid !== target.uid));
          flashAdmin(`Dados de ${target.email} apagados.`);
        } catch (err) {
          console.error(err);
          flashAdmin('Não foi possível apagar os dados.');
        }
      }
    });
  };

  // ==========================================
  // CÁLCULOS
  // ==========================================
  const summary = useMemo(
    () =>
      summarize({
        fixedExpenses: finance.fixedExpenses,
        expenses: finance.expenses,
        cards: finance.cards,
        salaryCents: finance.salaryCents,
        viewMonth,
        nowMonth
      }),
    [finance, viewMonth, nowMonth]
  );

  // Relatórios: gastos do mês por categoria + evolução dos últimos 6 meses
  const reports = useMemo(() => {
    const byCategory = spendingByCategory(summary.visible);
    const months = monthlyTotals({
      fixedExpenses: finance.fixedExpenses,
      expenses: finance.expenses,
      cards: finance.cards,
      salaryCents: finance.salaryCents,
      toMonth: viewMonth,
      nowMonth
    });
    return {
      byCategory,
      months,
      maxCategory: Math.max(0, ...byCategory.map((c) => c.cents)),
      maxMonth: Math.max(0, ...months.map((m) => m.total)),
      totalCategory: byCategory.reduce((acc, c) => acc + c.cents, 0)
    };
  }, [summary, finance, viewMonth, nowMonth]);

  const allCategories = useMemo(() => {
    const merged = [...DEFAULT_CATEGORIES];
    finance.customCategories.forEach((c) => {
      if (!merged.includes(c)) merged.push(c);
    });
    return merged;
  }, [finance.customCategories]);

  const [selectedCardId, setSelectedCardId] = useState('');
  const selectedCard = finance.cards.find((c) => c.id === selectedCardId) || finance.cards[0] || null;

  const monthOffsetText = (() => {
    const d = diffMonths(nowMonth, viewMonth);
    if (d === 0) return 'Mês atual';
    if (d > 0) return `+${d} ${d === 1 ? 'mês à frente' : 'meses à frente'}`;
    return `${d} ${d === -1 ? 'mês atrás' : 'meses atrás'}`;
  })();

  // ==========================================
  // SALÁRIO
  // ==========================================
  const [isEditingSalary, setIsEditingSalary] = useState(false);
  const [salaryInput, setSalaryInput] = useState('');

  const handleSaveSalary = () => {
    const cents = parseMaskedToCents(salaryInput);
    update((f) => ({ ...f, salaryCents: cents }));
    setIsEditingSalary(false);
  };

  // ==========================================
  // CARTÕES
  // ==========================================
  const [isCardDialogOpen, setIsCardDialogOpen] = useState(false);
  const EMPTY_CARD_FORM = { id: null, name: '', limit: '', closing: '1', due: '10' };
  const [cardForm, setCardForm] = useState(EMPTY_CARD_FORM);

  const handleSaveCard = (e) => {
    e.preventDefault();
    const name = cardForm.name.trim();
    if (!name) return;
    const card = {
      id: cardForm.id || newId('card'),
      name,
      limitCents: parseMaskedToCents(cardForm.limit),
      closingDay: clampDay(cardForm.closing, 1),
      dueDay: clampDay(cardForm.due, 10)
    };
    update((f) => ({
      ...f,
      cards: cardForm.id ? f.cards.map((c) => (c.id === card.id ? card : c)) : [...f.cards, card]
    }));
    if (!cardForm.id) setSelectedCardId(card.id);
    setCardForm(EMPTY_CARD_FORM);
    setIsCardDialogOpen(false);
  };

  const askDeleteCard = (card) => {
    const used = finance.expenses.filter((e) => e.cardId === card.id).length;
    // Fecha o modal de cartões antes de abrir a confirmação: com os dois
    // overlays escuros empilhados o fundo ficava todo preto e o Radix
    // bloqueava os cliques fora dele, travando os botões da confirmação.
    setIsCardDialogOpen(false);
    setConfirm({
      title: `Excluir cartão ${card.name}`,
      message: used
        ? `Este cartão tem ${used} gasto(s) lançado(s). Excluir o cartão também apaga esses gastos. Deseja continuar?`
        : 'Deseja realmente excluir este cartão?',
      confirmLabel: used ? 'Excluir cartão e gastos' : 'Excluir',
      onConfirm: () => {
        update((f) => ({
          ...f,
          cards: f.cards.filter((c) => c.id !== card.id),
          expenses: f.expenses.filter((e) => e.cardId !== card.id)
        }));
        if (cardForm.id === card.id) setCardForm(EMPTY_CARD_FORM);
        setIsCardDialogOpen(true);
      },
      onCancel: () => setIsCardDialogOpen(true)
    });
  };

  // ==========================================
  // CATEGORIAS E NOVO GASTO
  // ==========================================
  const [showCategoryCreator, setShowCategoryCreator] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');

  const EMPTY_FORM = {
    what: '', multi: false, multiText: '', where: '', amount: '', date: todayISO(),
    category: 'Alimentação', method: 'pix', cardId: '', installments: 1
  };
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const setF = (patch) => setForm((f) => ({ ...f, ...patch }));
  const formCard = finance.cards.find((c) => c.id === form.cardId) || finance.cards[0] || null;
  const formDate = parseLocalDate(form.date) || new Date();
  const invoiceHint =
    form.method === 'credit' && formCard
      ? `Entra na fatura com vencimento em ${monthLabel(firstInvoiceMonth(formCard, formDate))}.`
      : '';

  // Sem nenhum cartão, o método não pode ficar travado em "Crédito"
  // (acontecia ao excluir o cartão e só voltava com reload da página).
  useEffect(() => {
    if (finance.cards.length === 0) {
      if (form.method === 'credit') setForm((f) => ({ ...f, method: 'pix', cardId: '', installments: 1 }));
      if (edit && edit.method === 'credit') setEditState((s) => ({ ...s, method: 'pix', cardId: '', installments: 1 }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finance.cards]);

  const handleCreateCategory = (e) => {
    e.preventDefault();
    const name = newCategoryName.trim();
    if (!name) return;
    if (!allCategories.includes(name)) update((f) => ({ ...f, customCategories: [...f.customCategories, name] }));
    setF({ category: name });
    setNewCategoryName('');
    setShowCategoryCreator(false);
  };

  const handleAddExpense = (e) => {
    e.preventDefault();
    setFormError('');
    const cents = parseMaskedToCents(form.amount);
    if (!form.what.trim()) return setFormError('Informe o que foi gasto.');
    if (cents <= 0) return setFormError('Informe um valor maior que zero.');
    const isCredit = form.method === 'credit';
    if (isCredit && !formCard) return setFormError('Cadastre um cartão (botão Adicionar em "Cartões de Crédito") antes de lançar no crédito.');

    const date = parseLocalDate(form.date) || new Date();
    const extra = form.multi && form.multiText.trim() ? `, ${form.multiText.trim()}` : '';
    const isCreditForLimit = form.method === 'credit' && formCard;
    if (isCreditForLimit) {
      // O valor total da compra (todas as parcelas) compromete o limite do cartão.
      const limitErr = creditLimitError(formCard, finance.expenses, nowMonth, cents);
      if (limitErr) return setFormError(limitErr);
    }
    const expense = {
      id: newId('exp'),
      what: `${form.what.trim()}${extra}`,
      where: form.where.trim() || 'Não informado',
      amountCents: cents,
      category: form.category,
      paymentMethod: form.method,
      cardId: isCredit ? formCard.id : null,
      installments: isCredit ? Math.max(1, Math.min(MAX_INSTALLMENTS_FORM, Number(form.installments) || 1)) : 1,
      startMonth: isCredit ? firstInvoiceMonth(formCard, date) : ym(date),
      purchaseDate: form.date || null
    };
    update((f) => ({ ...f, expenses: [expense, ...f.expenses] }));
    setShowCategoryCreator(false);
    setNewCategoryName('');
    setForm({ ...EMPTY_FORM, date: todayISO(), category: form.category, method: form.method, cardId: form.cardId });
  };

  // ==========================================
  // EDITAR GASTO
  // ==========================================
  const [editId, setEditId] = useState(null);
  const [edit, setEditState] = useState(null);
  const [editError, setEditError] = useState('');
  const setE = (patch) => setEditState((s) => ({ ...s, ...patch }));

  const openEdit = (exp) => {
    setEditId(exp.id);
    setEditError('');
    setEditState({
      what: exp.what,
      where: exp.where,
      amount: centsToMasked(exp.amountCents),
      category: exp.category,
      method: exp.paymentMethod,
      cardId: exp.cardId || finance.cards[0]?.id || '',
      installments: Math.min(exp.installments, MAX_INSTALLMENTS_FORM),
      startMonth: exp.startMonth
    });
  };

  const handleSaveEdit = (e) => {
    e.preventDefault();
    setEditError('');
    const cents = parseMaskedToCents(edit.amount);
    if (cents <= 0) return setEditError('Informe um valor maior que zero.');
    if (!isValidMonth(edit.startMonth)) return setEditError('Informe o mês da 1ª cobrança.');
    const isCredit = edit.method === 'credit';
    if (isCredit && !finance.cards.some((c) => c.id === edit.cardId)) {
      return setEditError('Este gasto está no crédito, mas o cartão dele não está mais cadastrado. Cadastre um cartão ou troque a forma de pagamento para Pix ou Débito.');
    }
    if (isCredit) {
      // Na edição, o valor antigo do gasto não conta no limite usado.
      const card = finance.cards.find((c) => c.id === edit.cardId);
      const limitErr = creditLimitError(card, finance.expenses, nowMonth, cents, editId);
      if (limitErr) return setEditError(limitErr);
    }
    update((f) => ({
      ...f,
      expenses: f.expenses.map((x) =>
        x.id === editId
          ? {
              ...x,
              what: edit.what.trim() || x.what,
              where: edit.where.trim() || 'Não informado',
              amountCents: cents,
              category: edit.category,
              paymentMethod: edit.method,
              cardId: isCredit ? edit.cardId : null,
              installments: isCredit ? Math.max(1, Math.min(MAX_INSTALLMENTS_FORM, Number(edit.installments) || 1)) : 1,
              startMonth: edit.startMonth
            }
          : x
      )
    }));
    setEditId(null);
  };

  const askDeleteExpense = (exp) =>
    setConfirm({
      title: 'Excluir gasto',
      message: `Excluir "${exp.what}" (${formatBRL(exp.amountCents)})? Essa ação não pode ser desfeita.`,
      confirmLabel: 'Excluir',
      onConfirm: () => update((f) => ({ ...f, expenses: f.expenses.filter((x) => x.id !== exp.id) }))
    });

  // ==========================================
  // DESPESAS FIXAS
  // ==========================================
  const [fixedForm, setFixedForm] = useState({ id: null, name: '', amount: '' });

  const handleSaveFixed = (e) => {
    e.preventDefault();
    const name = fixedForm.name.trim();
    const cents = parseMaskedToCents(fixedForm.amount);
    if (!name || cents <= 0) return;
    update((f) => ({
      ...f,
      fixedExpenses: fixedForm.id
        ? f.fixedExpenses.map((x) => (x.id === fixedForm.id ? { ...x, name, amountCents: cents } : x))
        : [...f.fixedExpenses, { id: newId('fix'), name, amountCents: cents, paidMonths: [] }]
    }));
    setFixedForm({ id: null, name: '', amount: '' });
  };

  const toggleFixedPaid = (id) =>
    update((f) => ({
      ...f,
      fixedExpenses: f.fixedExpenses.map((x) => {
        if (x.id !== id) return x;
        const paid = x.paidMonths || [];
        return {
          ...x,
          paidMonths: paid.includes(viewMonth) ? paid.filter((m) => m !== viewMonth) : [...paid, viewMonth]
        };
      })
    }));

  const askDeleteFixed = (item) =>
    setConfirm({
      title: 'Excluir despesa fixa',
      message: `Excluir "${item.name}"? Ela deixa de contar em todos os meses.`,
      confirmLabel: 'Excluir',
      onConfirm: () => update((f) => ({ ...f, fixedExpenses: f.fixedExpenses.filter((x) => x.id !== item.id) }))
    });

  // ==========================================
  // LEITOR DE FATURA EM PDF
  // ==========================================
  const pdfInputRef = useRef(null);
  const [isReadingPdf, setIsReadingPdf] = useState(false);
  const [pdfModal, setPdfModal] = useState(null); // { cardId, items, error, fileName }

  const handlePdfUpload = async (event) => {
    const file = event.target.files?.[0];
    if (pdfInputRef.current) pdfInputRef.current.value = '';
    if (!file || readOnly) return;
    setIsReadingPdf(true);
    try {
      if (finance.cards.length === 0) {
        setPdfModal({ cardId: '', items: [], fileName: file.name, error: 'Cadastre pelo menos um cartão antes de importar uma fatura.' });
        return;
      }
      const text = await extractPdfText(file);
      const result = parseInvoiceText(text, file.name, finance.cards, selectedCard?.id || '');
      setPdfModal({
        ...result,
        fileName: file.name,
        error: result.items.length || result.credits?.length
          ? ''
          : 'Não encontrei lançamentos neste PDF. Ele pode ser uma imagem escaneada ou ter um formato diferente. Nada foi adicionado.'
      });
    } catch (err) {
      console.error(err);
      setPdfModal({
        cardId: '', items: [], fileName: file.name,
        error: 'Não consegui ler este PDF (ou o leitor não carregou). Verifique a internet e tente de novo. Nada foi adicionado.'
      });
    } finally {
      setIsReadingPdf(false);
    }
  };

  const handleConfirmPdf = () => {
    if (!pdfModal || !pdfModal.items.length) return;
    const cardId = pdfModal.cardId;
    // O mês da fatura vem do PDF; sem ele, usa o mês exibido (comportamento antigo).
    // Cada parcela cai no mês dela: a parcela indicada na fatura cai no mês da
    // fatura, e a 1ª parcela é (current - 1) meses antes (ex.: 2/4 de nov/2026
    // começa em out/2026; 12/12 de nov/2026 começa em dez/2025).
    const invoiceMonth = pdfModal.invoiceMonth || viewMonth;
    const imported = pdfModal.items.map((item) => ({
      id: newId('pdf'),
      what: item.what,
      where: `Fatura ${finance.cards.find((c) => c.id === cardId)?.name || ''}`.trim(),
      amountCents: item.totalCents,
      category: item.category,
      paymentMethod: 'credit',
      cardId,
      installments: item.totalInstallments,
      startMonth: invoiceStartMonth(invoiceMonth, item.currentInstallment),
      purchaseDate: null,
      // Data da linha na fatura (ex.: "01/11") — entra na chave de dedup.
      invoiceDate: item.date || null
    }));
    update((f) => {
      // A chave NÃO inclui o valor: o banco concentra os centavos de
      // arredondamento na 1ª parcela (ex.: 1/5 de R$ 15,87 na fatura de
      // novembro e 2/5 de R$ 15,83 na de dezembro), então o total calculado
      // (parcela × N) muda entre faturas da mesma compra. A chave inclui a
      // data da compra, que é a mesma em todas as faturas daquela compra.
      // Itens idênticos no MESMO lote não são comparados entre si (só com o
      // que já existe), então duas cobranças iguais no mesmo dia — ex.: 2x
      // R$ 7,70 em 01/11 — entram as duas.
      const key = (x) => `${x.cardId}|${x.what}|${x.startMonth}|${x.installments}|${x.invoiceDate || ''}`;
      const existing = new Set(f.expenses.map(key));
      return { ...f, expenses: [...imported.filter((x) => !existing.has(key(x))), ...f.expenses] };
    });
    setPdfModal(null);
  };

  // ==========================================
  // TELAS DE ESTADO (configuração, carregando, login)
  // ==========================================
  if (!isFirebaseConfigured) {
    return (
      <Screen>
        <div className="w-full max-w-lg bg-[#0f172a] border border-amber-500/40 rounded-2xl p-6 text-sm">
          <h1 className="text-lg font-bold text-white flex items-center gap-2 mb-3">
            <AlertCircle className="w-5 h-5 text-amber-400" /> Firebase não configurado
          </h1>
          <p className="text-slate-300 mb-3">
            Crie um arquivo <code className="text-emerald-400">.env</code> na raiz do projeto com as chaves do
            seu app Firebase (modelo no arquivo <code className="text-emerald-400">.env.example</code>) e reinicie
            o servidor com <code className="text-emerald-400">npm run dev</code>.
          </p>
          <p className="text-xs text-slate-400">
            O Vite só lê o .env na inicialização, e todas as variáveis precisam começar com VITE_.
          </p>
        </div>
      </Screen>
    );
  }

  if (!authReady) {
    return (
      <Screen>
        <p className="text-sm text-slate-400">Carregando…</p>
      </Screen>
    );
  }

  if (!user) {
    return (
      <Screen>
        <div className="w-full max-w-md bg-[#0f172a] border border-slate-800/80 rounded-2xl p-6 sm:p-8 shadow-2xl">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-11 h-11 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Wallet className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white tracking-tight">Controle Financeiro</h1>
              <p className="text-xs text-slate-400">Salário, cartões, parcelas e despesas em um só lugar</p>
            </div>
          </div>

          {authMode !== 'reset' && (
          <div className="grid grid-cols-2 gap-2 p-1 bg-[#090d16] rounded-xl mb-6 border border-slate-800">
            {[
              ['login', 'Entrar'],
              ['register', 'Criar conta']
            ].map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setAuthMode(mode);
                  setAuthError('');
                  setAuthInfo('');
                }}
                className={`py-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
                  authMode === mode ? 'bg-emerald-600 text-white shadow' : 'text-slate-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          )}

          {authError && (
            <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}
          {authInfo && (
            <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-start gap-2">
              <Check className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authInfo}</span>
            </div>
          )}

          {authMode === 'reset' ? (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div>
                <h2 className="text-base font-bold text-white mb-1">Recuperar senha</h2>
                <p className="text-xs text-slate-400">Digite o e-mail da conta e enviaremos um link para criar uma nova senha.</p>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">E-mail</label>
                <input type="email" value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} placeholder="seuemail@exemplo.com" autoComplete="email" className={INPUT + ' !py-2.5 sm:!text-sm'} />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-sm transition shadow-lg shadow-emerald-600/20 cursor-pointer"
              >
                {authBusy ? 'Aguarde…' : 'Enviar link de redefinição'}
              </button>
              <button type="button" onClick={() => { setAuthMode('login'); setAuthError(''); setAuthInfo(''); }} className="w-full py-2 text-xs text-slate-400 hover:text-white transition cursor-pointer">
                Voltar para o login
              </button>
            </form>
          ) : (
          <form onSubmit={authMode === 'login' ? handleLogin : handleRegister} className="space-y-4">
            {authMode === 'register' && (
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Seu nome</label>
                <input type="text" value={authName} onChange={(e) => setAuthName(e.target.value)} placeholder="Ex: Maria Silva" autoComplete="name" className={INPUT + ' !py-2.5 sm:!text-sm'} />
              </div>
            )}
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">E-mail</label>
              <input type="email" value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} placeholder="seuemail@exemplo.com" autoComplete="email" className={INPUT + ' !py-2.5 sm:!text-sm'} />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Senha {authMode === 'register' && '(mín. 6 caracteres)'}</label>
              <input type="password" value={authPassword} onChange={(e) => setAuthPassword(e.target.value)} placeholder="••••••••" autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} className={INPUT + ' !py-2.5 sm:!text-sm'} />
              {authMode === 'login' && (
                <button type="button" onClick={() => { setAuthMode('reset'); setAuthError(''); setAuthInfo(''); }} className="mt-2 text-[11px] text-emerald-400 hover:text-emerald-300 cursor-pointer">
                  Esqueci minha senha
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-sm transition shadow-lg shadow-emerald-600/20 cursor-pointer"
            >
              {authBusy ? 'Aguarde…' : authMode === 'login' ? 'Entrar' : 'Criar conta'}
            </button>
          </form>
          )}

          {authMode !== 'reset' && (
          <>
          <div className="my-5 flex items-center gap-3">
            <div className="h-px bg-slate-800 flex-1" />
            <span className="text-[11px] text-slate-500 uppercase tracking-wider">ou</span>
            <div className="h-px bg-slate-800 flex-1" />
          </div>

          <button
            type="button"
            onClick={handleGoogle}
            disabled={authBusy}
            className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-900 font-semibold text-sm flex items-center justify-center gap-2.5 transition shadow cursor-pointer"
          >
            <GoogleIcon />
            <span>Continuar com Google</span>
          </button>
          </>
          )}
        </div>
      </Screen>
    );
  }

  // Conta nova com e-mail/senha precisa verificar o e-mail antes de entrar.
  // Contas criadas antes do corte e contas com Google vinculado não são
  // travadas: o Google já verificou o e-mail, mesmo entrando com senha.
  const needsEmailVerification =
    user &&
    user.hasPassword &&
    !user.hasGoogle &&
    !user.emailVerified &&
    (user.createdAtMs || 0) >= EMAIL_VERIFICATION_ENFORCED_FROM_MS;

  if (needsEmailVerification) {
    return (
      <Screen>
        <div className="w-full max-w-md bg-[#0f172a] border border-slate-800/80 rounded-2xl p-6 sm:p-8 shadow-2xl">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-11 h-11 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Wallet className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white tracking-tight">Verifique seu e-mail</h1>
              <p className="text-xs text-slate-400">Só falta um passo para liberar o acesso</p>
            </div>
          </div>

          <p className="text-sm text-slate-300 mb-2">
            Enviamos um link de verificação para <span className="font-semibold text-white">{user.email}</span>.
          </p>
          <p className="text-xs text-slate-400 mb-6">
            Clique no link do e-mail para confirmar sua conta e liberar o painel. Confira também a caixa de spam.
          </p>

          {authError && (
            <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}
          {authInfo && (
            <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-start gap-2">
              <Check className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authInfo}</span>
            </div>
          )}

          <div className="space-y-3">
            <button
              type="button"
              onClick={handleAlreadyVerified}
              disabled={verifyBusy}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-sm transition shadow-lg shadow-emerald-600/20 cursor-pointer"
            >
              {verifyBusy ? 'Verificando…' : 'Já verifiquei, entrar'}
            </button>
            <button
              type="button"
              onClick={handleResendVerification}
              disabled={verifyBusy || verifyCooldown > 0}
              className="w-full py-2.5 rounded-xl bg-[#090d16] hover:bg-slate-800 disabled:opacity-60 border border-slate-800 text-slate-200 font-semibold text-sm transition cursor-pointer"
            >
              {verifyCooldown > 0 ? `Reenviar e-mail de verificação (${verifyCooldown}s)` : 'Reenviar e-mail de verificação'}
            </button>
            <button
              type="button"
              onClick={() => handleLogout()}
              className="w-full py-2 text-xs text-slate-400 hover:text-white transition cursor-pointer"
            >
              Voltar ao login
            </button>
          </div>
        </div>
      </Screen>
    );
  }

  // Primeiro login com Google: pede para criar uma senha antes do painel,
  // para a pessoa também poder entrar com e-mail e senha.
  // Contas com senha e contas Google antigas sem senha não veem este card
  // (para elas, o botão "Definir senha" do topo continua disponível).
  const showFirstPasswordCard =
    user &&
    !user.hasPassword &&
    !firstPwDismissed &&
    (user.createdAtMs || 0) > 0 &&
    Date.now() - user.createdAtMs < FIRST_PASSWORD_WINDOW_MS;

  if (showFirstPasswordCard) {
    return (
      <Screen>
        <div className="w-full max-w-md bg-[#0f172a] border border-slate-800/80 rounded-2xl p-6 sm:p-8 shadow-2xl">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-11 h-11 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Lock className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white tracking-tight">Defina sua senha</h1>
              <p className="text-xs text-slate-400">Só falta um passo para liberar o acesso</p>
            </div>
          </div>

          <p className="text-sm text-slate-300 mb-2">
            Você entrou com o Google. Crie uma senha para entrar também com e-mail e senha, sem precisar do Google toda vez.
          </p>
          <p className="text-xs text-slate-400 mb-6">
            Conta: <span className="font-semibold text-white">{user.email}</span>
          </p>

          {firstPwMsg.text && (
            <div className={`mb-4 p-3 rounded-xl border text-xs flex items-start gap-2 ${firstPwMsg.type === 'success' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-rose-500/10 border-rose-500/30 text-rose-300'}`}>
              {firstPwMsg.type === 'success' ? <Check className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
              <span>{firstPwMsg.text}</span>
            </div>
          )}

          <form onSubmit={handleFirstPassword} className="space-y-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Defina sua senha (mín. 6 caracteres)</label>
              <input type="password" value={firstPw.next} onChange={(e) => setFirstPw({ ...firstPw, next: e.target.value })} autoComplete="new-password" className={INPUT} disabled={firstPwBusy} autoFocus />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Confirme a senha</label>
              <input type="password" value={firstPw.confirm} onChange={(e) => setFirstPw({ ...firstPw, confirm: e.target.value })} autoComplete="new-password" className={INPUT} disabled={firstPwBusy} />
            </div>
            <button
              type="submit"
              disabled={firstPwBusy}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-sm transition shadow-lg shadow-emerald-600/20 cursor-pointer"
            >
              {firstPwBusy ? 'Salvando…' : 'Salvar senha e entrar'}
            </button>
            <button
              type="button"
              onClick={() => { setFirstPw({ next: '', confirm: '' }); setFirstPwMsg({ type: '', text: '' }); setFirstPwDismissed(true); }}
              className="w-full py-2 text-xs text-slate-400 hover:text-white transition cursor-pointer"
            >
              Definir depois
            </button>
          </form>
        </div>
      </Screen>
    );
  }

  // ==========================================
  // DASHBOARD
  // ==========================================
  const viewedProfile = readOnly ? adminUsers.find((u) => u.uid === viewUid) : null;
  const saveLabel =
    saveStatus === 'saving' ? 'Salvando…' : saveStatus === 'saved' ? '✓ Salvo na nuvem' : saveStatus === 'error' ? 'Erro ao salvar' : '';

  return (
    <div className="min-h-[100dvh] w-full max-w-[100vw] overflow-x-clip bg-[#070b14] text-slate-100 cursor-default pb-28 sm:pb-12 relative">
      <div className="fixed inset-0 bg-[#070b14] -z-10 pointer-events-none" />

      {/* HEADER */}
      <header className="border-b border-slate-800/80 bg-[#0b1120]/95 backdrop-blur sticky top-0 z-30 w-full">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-lg font-bold text-white tracking-tight truncate">Controle Financeiro</h1>
                {user.isAdmin && (
                  <span className="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/30 flex items-center gap-1 shrink-0">
                    <Shield className="w-3 h-3" /> Admin
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 truncate">
                Olá, {user.name}
                {saveLabel && (
                  <>
                    {' · '}
                    <span className={saveStatus === 'error' ? 'text-rose-400' : saveStatus === 'saved' ? 'text-emerald-400' : 'text-slate-400'}>
                      {saveLabel}
                    </span>
                    {saveStatus === 'error' && (
                      <button type="button" onClick={retrySave} className="ml-1 underline text-rose-300 cursor-pointer">
                        tentar de novo
                      </button>
                    )}
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
            {/* Navegador de meses */}
            <div className="flex items-center gap-1 bg-[#0f172a] border border-slate-800 rounded-xl p-1 w-full sm:w-auto min-w-0">
              <button type="button" onClick={() => setViewMonth((m) => addMonths(m, -1))} className="px-2 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700/80 text-slate-200 text-[11px] sm:text-xs font-semibold flex items-center gap-1 transition cursor-pointer shrink-0" title="Mês anterior">
                <ChevronLeft className="w-3.5 h-3.5 text-emerald-400" />
                <span className="hidden sm:inline">Anterior</span>
              </button>
              <div className="px-2 text-center min-w-[110px] sm:min-w-[140px] flex-1">
                <span className="text-[9px] sm:text-[10px] uppercase tracking-wider text-slate-400 font-semibold block">{monthOffsetText}</span>
                <span className="text-[11px] sm:text-xs font-extrabold text-emerald-400 block leading-tight truncate">{monthLabel(viewMonth)}</span>
              </div>
              <button type="button" onClick={() => setViewMonth((m) => addMonths(m, 1))} className="px-2 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-[11px] sm:text-xs font-semibold flex items-center gap-1 transition cursor-pointer shrink-0" title="Próximo mês">
                <span className="hidden sm:inline">Próximo</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              {viewMonth !== nowMonth && (
                <button type="button" onClick={() => setViewMonth(nowMonth)} className="px-2 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-[11px] sm:text-xs font-semibold flex items-center gap-1 transition cursor-pointer shrink-0" title="Voltar ao mês atual">
                  <Calendar className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Hoje</span>
                </button>
              )}
            </div>

            <input ref={pdfInputRef} type="file" accept="application/pdf" onChange={handlePdfUpload} className="hidden" />
            <button type="button" onClick={() => pdfInputRef.current && pdfInputRef.current.click()} disabled={isReadingPdf || readOnly || loadState !== 'ready'} title="Importar fatura em PDF: abre o seletor de arquivo para ler os lançamentos do PDF" className="px-2.5 py-2 rounded-xl bg-purple-600/20 hover:bg-purple-600/30 disabled:opacity-40 border border-purple-500/40 text-purple-300 text-[11px] sm:text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer">
              <FileText className="w-3.5 h-3.5" />
              <span>{isReadingPdf ? 'Lendo…' : 'Importar fatura PDF'}</span>
            </button>

            <button type="button" onClick={openPasswordModal} className="px-2.5 py-2 rounded-xl bg-[#0f172a] hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs font-medium flex items-center gap-1.5 transition cursor-pointer" title={user.hasPassword ? 'Alterar senha' : 'Definir senha'}>
              <Lock className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">{user.hasPassword ? 'Alterar senha' : 'Definir senha'}</span>
            </button>

            {user.isAdmin && (
              <div className="flex items-center bg-[#0f172a] p-1 rounded-xl border border-slate-800">
                <button type="button" onClick={() => setViewMode('preview')} className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${viewMode === 'preview' ? 'bg-slate-800 text-emerald-400' : 'text-slate-400 hover:text-white'}`}>
                  <Eye className="w-3.5 h-3.5" />
                  <span>App</span>
                </button>
                <button type="button" onClick={() => setViewMode('admin')} className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${viewMode === 'admin' ? 'bg-slate-800 text-amber-400' : 'text-slate-400 hover:text-white'}`}>
                  <Users className="w-3.5 h-3.5" />
                  <span>Usuários</span>
                </button>
              </div>
            )}

            <button type="button" onClick={() => handleLogout()} className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-400 transition cursor-pointer" title="Sair">
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-3 sm:px-6 pt-4 sm:pt-6 space-y-5 sm:space-y-6">
        {readOnly && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              Você está vendo os dados de <strong>{viewedProfile?.name || 'outro usuário'}</strong> {viewedProfile?.email ? `(${viewedProfile.email})` : ''} — somente leitura.
            </span>
            <button type="button" onClick={() => setViewUid(null)} className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 font-semibold cursor-pointer">
              Voltar para os meus dados
            </button>
          </div>
        )}

        {migrationNotice && !readOnly && (
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex flex-wrap items-center justify-between gap-2">
            <span>Importamos os dados que estavam salvos neste navegador para a sua conta na nuvem. Confira se está tudo certo.</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  setConfirm({
                    title: 'Começar do zero',
                    message: 'Isso apaga o salário, cartões, despesas fixas e gastos desta conta. Deseja continuar?',
                    confirmLabel: 'Apagar tudo e recomeçar',
                    onConfirm: () => {
                      update(() => emptyFinance());
                      setMigrationNotice(false);
                    }
                  })
                }
                className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 font-semibold cursor-pointer"
              >
                Começar do zero
              </button>
              <button type="button" onClick={() => setMigrationNotice(false)} className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer">
                Está certo
              </button>
            </div>
          </div>
        )}

        {viewMode === 'admin' && user.isAdmin ? (
          <div className="bg-[#0f172a] border border-amber-500/30 rounded-2xl p-6 shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <Shield className="w-5 h-5 text-amber-400" />
                <h2 className="text-base font-bold text-white">Usuários cadastrados</h2>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-400">
                <span>Total: {adminUsers.length}</span>
                <button type="button" onClick={loadAdminUsers} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer">
                  Atualizar
                </button>
              </div>
            </div>

            {adminFeedback && (
              <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">{adminFeedback}</div>
            )}
            {adminLoading && <p className="text-xs text-slate-400">Carregando usuários…</p>}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {adminUsers.map((u) => (
                <div key={u.uid} className="bg-[#090d16] border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-white truncate">
                      {u.name} {u.uid === user.uid && <span className="text-[10px] text-emerald-400 font-semibold">(você)</span>}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5 break-all">{u.email}</p>
                    {adminEditUid === u.uid && (
                      <div className="mt-3 p-2.5 rounded-xl bg-[#0f172a] border border-emerald-500/40 space-y-2">
                        <input type="text" value={adminEditName} onChange={(e) => setAdminEditName(e.target.value)} placeholder="Novo nome…" className={INPUT} autoFocus />
                        <div className="flex justify-end gap-1.5">
                          <button type="button" onClick={() => setAdminEditUid(null)} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300 cursor-pointer">Cancelar</button>
                          <button type="button" onClick={() => handleAdminSaveName(u.uid)} className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-bold text-white cursor-pointer">Salvar</button>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-1.5">
                    <button type="button" onClick={() => { setAdminEditUid(u.uid); setAdminEditName(u.name || ''); }} className="px-2.5 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-[11px] font-semibold text-emerald-400 flex items-center gap-1 cursor-pointer">
                      <Edit2 className="w-3 h-3" /> Nome
                    </button>
                    {u.uid !== user.uid && (
                      <>
                        <button type="button" onClick={() => { setViewUid(u.uid); setViewMode('preview'); }} className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-[11px] font-semibold text-emerald-300 flex items-center gap-1 cursor-pointer">
                          <Eye className="w-3 h-3" /> Ver dados
                        </button>
                        <button type="button" onClick={() => askAdminDelete(u)} className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[11px] font-semibold text-rose-400 flex items-center gap-1 cursor-pointer">
                          <Trash2 className="w-3 h-3" /> Apagar dados
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : loadState === 'loading' || loadState === 'idle' ? (
          <p className="text-sm text-slate-400 py-16 text-center">Carregando seus dados…</p>
        ) : loadState === 'error' ? (
          <div className="max-w-lg mx-auto p-5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm text-center space-y-3">
            <p>{loadError}</p>
            <button type="button" onClick={() => setLoadTick((t) => t + 1)} className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer">
              Tentar de novo
            </button>
          </div>
        ) : (
          <fieldset disabled={readOnly} className="min-w-0 space-y-5 sm:space-y-6">
            {/* LINHA SUPERIOR: 3 PAINÉIS */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* SALÁRIO */}
              <div className={PANEL + ' flex flex-col justify-between'}>
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <Wallet className="w-4 h-4 text-emerald-400" />
                      <h2 className="text-sm font-bold text-white">Painel de Salário</h2>
                    </div>
                    <button type="button" onClick={() => { setSalaryInput(centsToMasked(finance.salaryCents)); setIsEditingSalary(!isEditingSalary); }} className="text-xs text-emerald-400 hover:text-emerald-300 flex items-center gap-1 transition cursor-pointer">
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>{isEditingSalary ? 'Fechar' : 'Editar'}</span>
                    </button>
                  </div>
                  <div className="bg-[#092222]/70 border border-emerald-500/25 rounded-xl p-4 mb-4">
                    {isEditingSalary ? (
                      <div>
                        <label className="block text-[11px] text-emerald-300/80 mb-1">Salário mensal (R$):</label>
                        <div className="flex items-center gap-2">
                          <input type="text" inputMode="numeric" value={salaryInput} onChange={(e) => setSalaryInput(formatInputCurrency(e.target.value))} placeholder="0,00" className="w-full bg-[#070b14] border border-emerald-500/50 rounded-lg px-3 py-1.5 text-lg font-bold text-emerald-400 outline-none" autoFocus />
                          <button type="button" onClick={handleSaveSalary} className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold transition cursor-pointer">Salvar</button>
                        </div>
                        {salaryInput ? <p className="text-[11px] text-emerald-300/80 mt-1">Vai salvar: {maskedPreview(salaryInput) || 'R$ 0,00'}</p> : null}
                      </div>
                    ) : (
                      <>
                        <p className="text-xs text-slate-400 mb-1">Saldo livre estimado</p>
                        <p className={`text-2xl sm:text-3xl font-extrabold tracking-tight ${summary.freeBalance >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {formatBRL(summary.freeBalance)}
                        </p>
                      </>
                    )}
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
                  <span className="text-slate-400">Salário informado:</span>
                  <span className="font-bold text-white">{formatBRL(finance.salaryCents)}</span>
                </div>
              </div>

              {/* CARTÕES */}
              <div className={PANEL + ' flex flex-col justify-between'}>
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <CreditCard className="w-4 h-4 text-purple-400" />
                      <h2 className="text-sm font-bold text-white">Cartões de Crédito</h2>
                    </div>
                    <button type="button" onClick={() => { setCardForm(EMPTY_CARD_FORM); setIsCardDialogOpen(true); }} className="text-xs text-purple-400 hover:text-purple-300 flex items-center gap-1 transition cursor-pointer">
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar</span>
                    </button>
                  </div>

                  {selectedCard ? (
                    <>
                      <div className="relative mb-3">
                        <select value={selectedCard.id} onChange={(e) => setSelectedCardId(e.target.value)} className="w-full appearance-none bg-[#161f33] hover:bg-[#1c2740] border border-slate-700/80 hover:border-purple-500/60 focus:border-purple-500 rounded-xl px-3.5 py-2 pr-9 text-xs font-semibold text-white outline-none transition cursor-pointer">
                          {finance.cards.map((c) => (
                            <option key={c.id} value={c.id} className="bg-[#0f172a] text-white">{c.name}</option>
                          ))}
                        </select>
                        <ChevronDown className="w-4 h-4 text-purple-300 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                      </div>
                      <div className="bg-[#1e1533]/80 border border-purple-500/30 rounded-xl p-3.5 mb-3">
                        <span className="text-[11px] text-slate-300 block mb-1">Limite disponível ({selectedCard.name})</span>
                        <p className="text-2xl font-extrabold text-purple-400 tracking-tight">
                          {formatBRL(Math.max(0, selectedCard.limitCents - (summary.cardUsage[selectedCard.id] || 0)))}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-purple-400" />
                          <span>Fecha dia {selectedCard.closingDay} • Vence dia {selectedCard.dueDay}</span>
                        </p>
                      </div>
                    </>
                  ) : (
                    <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 mb-3 text-xs text-slate-400 text-center">
                      Nenhum cartão cadastrado. Clique em Adicionar para cadastrar um.
                    </div>
                  )}
                </div>
                <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
                  <span className="text-slate-400">Limite: <strong className="text-white">{formatBRL(selectedCard ? selectedCard.limitCents : 0)}</strong></span>
                  <span className="text-slate-400">Em uso: <strong className="text-rose-400">{formatBRL(selectedCard ? summary.cardUsage[selectedCard.id] || 0 : 0)}</strong></span>
                </div>
              </div>

              {/* TOTAL DE GASTOS */}
              <div className={PANEL + ' flex flex-col justify-between'}>
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <TrendingDown className="w-4 h-4 text-rose-400" />
                      <h2 className="text-sm font-bold text-white">Total de Gastos</h2>
                    </div>
                    <span className="text-[11px] text-slate-400">{monthLabel(viewMonth)}</span>
                  </div>
                  <div className="space-y-2.5 text-xs mb-4">
                    <div className="flex items-center justify-between"><span className="text-slate-400">Despesas fixas:</span><span className="font-semibold text-white">{formatBRL(summary.totalFixed)}</span></div>
                    <div className="flex items-center justify-between"><span className="text-slate-400">Parcelas do mês:</span><span className="font-semibold text-white">{formatBRL(summary.monthlyInstallments)}</span></div>
                    <div className="flex items-center justify-between"><span className="text-slate-400">Total restante a pagar:</span><span className="font-semibold text-white">{formatBRL(summary.remainingAccumulated)}</span></div>
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between">
                  <span className="text-xs font-bold text-white">Comprometido:</span>
                  <span className="text-sm font-extrabold text-rose-400">{formatBRL(summary.committed)}</span>
                </div>
              </div>
            </div>

            {/* RELATÓRIOS */}
            <div className={PANEL}>
              <div className="flex items-center gap-2 mb-4">
                <TrendingDown className="w-4 h-4 text-emerald-400" />
                <h2 className="text-sm font-bold text-white">Relatórios</h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Gastos por categoria no mês exibido */}
                <div>
                  <h3 className="text-xs font-bold text-slate-300 mb-1">Gastos por categoria — {monthLabel(viewMonth)}</h3>
                  <p className="text-[11px] text-slate-500 mb-3">Soma da parcela do mês de cada gasto. Total: {formatBRL(reports.totalCategory)}</p>
                  {reports.byCategory.length === 0 ? (
                    <p className="text-xs text-slate-500">Nenhum gasto neste mês.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {reports.byCategory.map((c) => (
                        <div key={c.category}>
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="text-slate-300">{c.category}</span>
                            <span className="font-bold text-white">{formatBRL(c.cents)}</span>
                          </div>
                          <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-500"
                              style={{ width: `${reports.maxCategory ? Math.max(4, (c.cents / reports.maxCategory) * 100) : 0}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {/* Evolução dos últimos 6 meses */}
                <div>
                  <h3 className="text-xs font-bold text-slate-300 mb-1">Evolução — últimos 6 meses</h3>
                  <p className="text-[11px] text-slate-500 mb-3 flex items-center gap-1.5 flex-wrap">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm bg-blue-500" /> Despesas fixas
                    <span className="inline-block w-2.5 h-2.5 rounded-sm bg-amber-500 ml-2" /> Parcelas e gastos do mês
                  </p>
                  {reports.maxMonth === 0 ? (
                    <p className="text-xs text-slate-500">Nenhum gasto registrado no período.</p>
                  ) : (
                    <div className="flex items-end gap-2 h-40">
                      {reports.months.map((m) => {
                        const barH = reports.maxMonth ? Math.max(4, Math.round((m.total / reports.maxMonth) * 120)) : 0;
                        const fixedH = m.total ? Math.round((m.fixed / m.total) * barH) : 0;
                        const instH = Math.max(0, barH - fixedH);
                        return (
                          <div key={m.month} className="flex-1 flex flex-col items-center justify-end gap-1 min-w-0">
                            <span className="text-[10px] font-bold text-white whitespace-nowrap">{formatBRL(m.total)}</span>
                            <div className="w-full max-w-[44px] rounded-t-md overflow-hidden flex flex-col-reverse" style={{ height: `${barH}px` }}>
                              <div className="bg-blue-500 w-full" style={{ height: `${fixedH}px` }} title={`Despesas fixas: ${formatBRL(m.fixed)}`} />
                              <div className="bg-amber-500 w-full" style={{ height: `${instH}px` }} title={`Parcelas e gastos: ${formatBRL(m.installments)}`} />
                            </div>
                            <span className="text-[10px] text-slate-400 whitespace-nowrap">
                              {m.label.split(' ')[0].slice(0, 3)}/{m.month.slice(2, 4)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* GERENCIAR CARTÕES (modal shadcn) */}
            <Dialog open={isCardDialogOpen} onOpenChange={(open) => { setIsCardDialogOpen(open); if (!open) setCardForm(EMPTY_CARD_FORM); }}>
              <DialogContent className="max-h-[85dvh] overflow-y-auto border-purple-500/40 sm:max-w-xl">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 text-purple-300">
                    <CreditCard className="w-4 h-4" />
                    Cartões de crédito
                  </DialogTitle>
                  <DialogDescription className="text-slate-400">
                    Adicione um cartão ou edite os limites e as datas de fechamento e vencimento.
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleSaveCard} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input type="text" value={cardForm.name} onChange={(e) => setCardForm({ ...cardForm, name: e.target.value })} placeholder="Nome (ex: Nubank)" className={INPUT} />
                  <div>
                    <input type="text" inputMode="numeric" value={cardForm.limit} onChange={(e) => setCardForm({ ...cardForm, limit: formatInputCurrency(e.target.value) })} placeholder="Limite total (R$)" className={INPUT} />
                    {cardForm.limit ? <p className="text-[11px] text-purple-300 mt-1">{maskedPreview(cardForm.limit) || 'R$ 0,00'}</p> : null}
                  </div>
                  <input type="number" min="1" max="31" value={cardForm.closing} onChange={(e) => setCardForm({ ...cardForm, closing: e.target.value })} placeholder="Dia de fechamento" title="Dia de fechamento da fatura" className={INPUT} />
                  <input type="number" min="1" max="31" value={cardForm.due} onChange={(e) => setCardForm({ ...cardForm, due: e.target.value })} placeholder="Dia de vencimento" title="Dia de vencimento da fatura" className={INPUT} />
                  <div className="sm:col-span-2 flex gap-2">
                    <button type="submit" className="flex-1 bg-purple-600 hover:bg-purple-500 text-white font-semibold text-xs rounded-xl py-2 px-4 flex items-center justify-center gap-1.5 transition cursor-pointer">
                      <Plus className="w-4 h-4" />
                      <span>{cardForm.id ? 'Atualizar cartão' : 'Adicionar cartão'}</span>
                    </button>
                    <button type="button" onClick={() => setIsCardDialogOpen(false)} className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs rounded-xl transition cursor-pointer">
                      Cancelar
                    </button>
                  </div>
                </form>
                {finance.cards.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {finance.cards.map((c) => (
                      <div key={c.id} className="bg-[#090d16] border border-slate-800 rounded-xl p-3 flex items-center justify-between">
                        <div>
                          <p className="text-xs font-bold text-white">{c.name}</p>
                          <p className="text-[11px] text-slate-400">Limite: {formatBRL(c.limitCents)} • Fecha dia {c.closingDay} / Vence dia {c.dueDay}</p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button type="button" onClick={() => setCardForm({ id: c.id, name: c.name, limit: centsToMasked(c.limitCents), closing: String(c.closingDay), due: String(c.dueDay) })} className="p-1.5 text-slate-400 hover:text-purple-400 transition cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                          <button type="button" onClick={() => askDeleteCard(c)} className="p-1.5 text-slate-400 hover:text-rose-400 transition cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </DialogContent>
            </Dialog>

            {/* LINHA CENTRAL */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* NOVO GASTO */}
              <div className={PANEL + ' lg:col-span-4 min-w-0'}>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2">
                    <ShoppingBag className="w-4 h-4 text-emerald-400" />
                    <h2 className="text-sm font-bold text-white">Registrar Novo Gasto</h2>
                  </div>
                  <button type="button" onClick={() => setShowCategoryCreator(!showCategoryCreator)} className="text-xs text-emerald-400 hover:text-emerald-300 flex items-center gap-1 transition cursor-pointer">
                    <Plus className="w-3.5 h-3.5" />
                    <span>Nova categoria</span>
                  </button>
                </div>

                {showCategoryCreator && (
                  <div className="mb-4 p-3 rounded-xl bg-[#090d16] border border-emerald-500/30 flex items-center gap-2">
                    <input type="text" value={newCategoryName} onChange={(e) => setNewCategoryName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') handleCreateCategory(e); }} placeholder="Nome da nova categoria…" className="w-full bg-transparent text-xs text-white outline-none" autoFocus />
                    <button type="button" onClick={handleCreateCategory} className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold transition cursor-pointer">Salvar</button>
                    <button type="button" onClick={() => { setNewCategoryName(''); setShowCategoryCreator(false); }} className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-semibold transition cursor-pointer">Cancelar</button>
                  </div>
                )}

                <form onSubmit={handleAddExpense} className="space-y-3.5">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">O que foi gasto?</label>
                    <input type="text" value={form.what} onChange={(e) => setF({ what: e.target.value })} placeholder="Ex: Supermercado, Teclado…" className={INPUT} />
                    {form.what.trim() && (
                      <div className="mt-2 p-2.5 rounded-xl bg-[#090d16]/90 border border-slate-800/90 space-y-2">
                        <button type="button" onClick={() => setF({ multi: !form.multi })} className="flex items-center gap-2 text-xs text-emerald-400 hover:text-emerald-300 transition cursor-pointer">
                          {form.multi ? <CheckSquare className="w-4 h-4 text-emerald-400" /> : <Square className="w-4 h-4 text-slate-500" />}
                          <span>A compra teve vários itens?</span>
                        </button>
                        {form.multi && (
                          <input type="text" value={form.multiText} onChange={(e) => setF({ multiText: e.target.value })} placeholder="Outros itens (ex: Mouse, Cabo…) — informe o valor TOTAL abaixo" className="w-full bg-[#0f172a] border border-slate-700 focus:border-emerald-500 rounded-lg px-3 py-1.5 text-xs text-white outline-none" />
                        )}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Onde foi gasto?</label>
                    <input type="text" value={form.where} onChange={(e) => setF({ where: e.target.value })} placeholder="Ex: Aliexpress, Carrefour…" className={INPUT} />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="min-w-0">
                      <label className="block text-[11px] text-slate-400 mb-1">Valor total (R$)</label>
                      <input type="text" inputMode="numeric" value={form.amount} onChange={(e) => setF({ amount: formatInputCurrency(e.target.value) })} placeholder="0,00" className={INPUT + ' font-semibold'} />
                      {form.amount ? <p className="text-[11px] text-emerald-300 mt-1">{maskedPreview(form.amount) || 'R$ 0,00'}</p> : null}
                    </div>
                    <div className="min-w-0">
                      <label className="block text-[11px] text-slate-400 mb-1">Data da compra</label>
                      {/* O visual (fundo/borda) fica no embrulho com overflow escondido:
                          o input de data nativo do Safari soma padding por fora dos 100%
                          e estourava o painel; sem borda/padding próprio, nada sai daqui. */}
                      <div className="w-full overflow-hidden bg-[#090d16] border border-slate-800 focus-within:border-emerald-500 rounded-xl px-3 py-2">
                        <input type="date" value={form.date} onChange={(e) => setF({ date: e.target.value })} className="w-full min-w-0 bg-transparent text-base sm:text-xs text-white outline-none" style={{ minWidth: 0 }} />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Categoria</label>
                    <div className="relative">
                      <select value={form.category} onChange={(e) => setF({ category: e.target.value })} className={INPUT + ' appearance-none pr-9 cursor-pointer'}>
                        {allCategories.map((cat) => (<option key={cat} value={cat} className="bg-[#0f172a] text-white">{cat}</option>))}
                      </select>
                      <ChevronDown className="w-4 h-4 text-emerald-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1.5">Forma de pagamento</label>
                    <div className="grid grid-cols-3 gap-2">
                      {PAYMENT_METHODS.map((m) => (
                        <button key={m.id} type="button" onClick={() => setF({ method: m.id })} className={`py-2 px-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${form.method === m.id ? (m.id === 'credit' ? 'bg-purple-600 border-purple-500 text-white shadow' : 'bg-emerald-600 border-emerald-500 text-white shadow') : 'bg-[#090d16] border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'}`}>
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {form.method === 'credit' && (
                    <div className="p-3 rounded-xl bg-[#18112b] border border-purple-500/30 space-y-2.5">
                      {formCard ? (
                        <>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[10px] text-purple-300 mb-1">Cartão</label>
                              <div className="relative">
                                <select value={formCard.id} onChange={(e) => setF({ cardId: e.target.value })} className="w-full appearance-none bg-[#090d16] border border-purple-500/40 rounded-lg px-2.5 py-1.5 pr-7 text-xs text-white outline-none cursor-pointer">
                                  {finance.cards.map((c) => (<option key={c.id} value={c.id} className="bg-[#0f172a]">{c.name}</option>))}
                                </select>
                                <ChevronDown className="w-3.5 h-3.5 text-purple-300 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" />
                              </div>
                            </div>
                            <div>
                              <label className="block text-[10px] text-purple-300 mb-1">Parcelas</label>
                              <div className="relative">
                                <select value={form.installments} onChange={(e) => setF({ installments: Number(e.target.value) })} className="w-full appearance-none bg-[#090d16] border border-purple-500/40 rounded-lg px-2.5 py-1.5 pr-7 text-xs text-white outline-none cursor-pointer">
                                  {Array.from({ length: 24 }, (_, i) => i + 1).map((n) => (<option key={n} value={n} className="bg-[#0f172a]">{n === 1 ? '1x (à vista)' : `${n}x`}</option>))}
                                </select>
                                <ChevronDown className="w-3.5 h-3.5 text-purple-300 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" />
                              </div>
                            </div>
                          </div>
                          {invoiceHint && <p className="text-[11px] text-purple-200">{invoiceHint}</p>}
                          <p className="text-[11px] text-purple-200">
                            Limite disponível: <strong className="text-white">{formatBRL(availableLimitCents(formCard, finance.expenses, nowMonth))}</strong>
                          </p>
                        </>
                      ) : (
                        <p className="text-[11px] text-purple-200">Cadastre um cartão em “Cartões de Crédito → Adicionar” para lançar no crédito.</p>
                      )}
                    </div>
                  )}

                  {formError && (
                    <p className="text-[11px] text-rose-300 flex items-start gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{formError}</span>
                    </p>
                  )}

                  <button type="submit" className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-600/20 transition cursor-pointer">
                    <Plus className="w-4 h-4" />
                    <span>Lançar gasto</span>
                  </button>
                </form>
              </div>

              {/* HISTÓRICO */}
              <div className={PANEL + ' lg:col-span-8 min-w-0 flex flex-col min-h-[320px] max-h-[460px] lg:max-h-[720px]'}>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4 shrink-0">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-amber-400" />
                    <h2 className="text-sm font-bold text-white">Histórico de Gastos e Parcelas</h2>
                  </div>
                  <span className="text-xs text-slate-400">Exibindo: <strong className="text-emerald-400">{monthLabel(viewMonth)}</strong></span>
                </div>
                <div className="overflow-y-auto flex-1 min-h-0 pr-1">
                  <div className="hidden lg:block">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                        <th className="pb-2.5 font-medium">O que foi gasto</th>
                        <th className="pb-2.5 font-medium">Onde</th>
                        <th className="pb-2.5 font-medium">Categoria</th>
                        <th className="pb-2.5 font-medium">Pagamento</th>
                        <th className="pb-2.5 font-medium">Parcelas</th>
                        <th className="pb-2.5 font-medium">Restante</th>
                        <th className="pb-2.5 font-medium text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 text-xs">
                      {summary.visible.length === 0 ? (
                        <tr><td colSpan={7} className="py-16 text-center text-slate-500">Nenhum gasto neste mês.</td></tr>
                      ) : (
                        summary.visible.map((exp) => {
                          const card = finance.cards.find((c) => c.id === exp.cardId);
                          const isPaid = exp.status === 'paid';
                          const isScheduled = exp.status === 'scheduled';
                          return (
                            <tr key={exp.id} className={`transition ${isPaid ? 'opacity-60 bg-slate-900/30' : 'hover:bg-slate-800/30'}`}>
                              <td className={`py-3 font-semibold ${isPaid ? 'line-through text-slate-400' : 'text-white'}`}>{exp.what}</td>
                              <td className="py-3 text-slate-400">{exp.where}</td>
                              <td className="py-3"><span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 text-[11px]">{exp.category}</span></td>
                              <td className="py-3 text-slate-300">
                                {exp.paymentMethod === 'credit' ? `Cartão: ${card ? card.name : 'Crédito'}` : exp.paymentMethod === 'debit' ? 'Débito' : 'Pix'}
                              </td>
                              <td className="py-3">
                                {isPaid ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[11px] font-semibold"><Check className="w-3 h-3" />Quitado ({exp.installments}/{exp.installments})</span>
                                ) : isScheduled ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-500/10 border border-purple-500/30 text-purple-300 text-[11px] font-semibold">Começa em {monthLabel(exp.startMonth)} (1/{exp.installments} de {formatBRL(exp.installmentCents)})</span>
                                ) : exp.installments > 1 ? (
                                  <span className="text-amber-400 font-semibold">{exp.currentInstallment}/{exp.installments} de <strong className="text-white">{formatBRL(exp.installmentCents)}</strong></span>
                                ) : (
                                  <span className="text-slate-300">À vista: {formatBRL(exp.amountCents)}</span>
                                )}
                              </td>
                              <td className="py-3 font-bold text-white">{isPaid ? <span className="text-emerald-400">{formatBRL(0)}</span> : formatBRL(exp.remainingCents)}</td>
                              <td className="py-3 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <button type="button" onClick={() => openEdit(exp)} className="p-1.5 text-slate-400 hover:text-emerald-400 transition cursor-pointer" title="Editar"><Edit2 className="w-3.5 h-3.5" /></button>
                                  <button type="button" onClick={() => askDeleteExpense(exp)} className="p-1.5 text-slate-400 hover:text-rose-400 transition cursor-pointer" title="Excluir"><Trash2 className="w-3.5 h-3.5" /></button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                  </div>
                  {/* No celular a tabela não cabe: cada gasto vira um cartão empilhado, sem rolagem horizontal */}
                  <div className="lg:hidden space-y-2">
                    {summary.visible.length === 0 ? (
                      <p className="py-16 text-center text-slate-500 text-xs">Nenhum gasto neste mês.</p>
                    ) : (
                      summary.visible.map((exp) => {
                        const card = finance.cards.find((c) => c.id === exp.cardId);
                        const isPaid = exp.status === 'paid';
                        const isScheduled = exp.status === 'scheduled';
                        return (
                          <div key={exp.id} className={`bg-[#090d16] border border-slate-800/90 rounded-xl px-3 py-2.5 ${isPaid ? 'opacity-60' : ''}`}>
                            <div className="flex items-start justify-between gap-2">
                              <p className={`text-xs font-semibold leading-snug min-w-0 ${isPaid ? 'line-through text-slate-400' : 'text-white'}`}>{exp.what}</p>
                              <span className="text-xs font-bold text-white shrink-0">{isPaid ? <span className="text-emerald-400">{formatBRL(0)}</span> : formatBRL(exp.remainingCents)}</span>
                            </div>
                            <div className="flex items-center justify-between gap-2 mt-1.5">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 text-[11px] text-slate-400">
                                <span className="px-1.5 py-0.5 rounded-md bg-slate-800 text-slate-300">{exp.category}</span>
                                {exp.where ? <span className="truncate">{exp.where}</span> : null}
                                <span>{exp.paymentMethod === 'credit' ? `Cartão: ${card ? card.name : 'Crédito'}` : exp.paymentMethod === 'debit' ? 'Débito' : 'Pix'}</span>
                                {isPaid ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold"><Check className="w-3 h-3" />Quitado ({exp.installments}/{exp.installments})</span>
                                ) : isScheduled ? (
                                  <span className="text-purple-300 font-semibold">Começa em {monthLabel(exp.startMonth)} (1/{exp.installments} de {formatBRL(exp.installmentCents)})</span>
                                ) : exp.installments > 1 ? (
                                  <span className="text-amber-400 font-semibold">{exp.currentInstallment}/{exp.installments} de {formatBRL(exp.installmentCents)}</span>
                                ) : (
                                  <span>À vista: {formatBRL(exp.amountCents)}</span>
                                )}
                              </div>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button type="button" onClick={() => openEdit(exp)} className="p-1.5 text-slate-400 hover:text-emerald-400 transition cursor-pointer" title="Editar"><Edit2 className="w-3.5 h-3.5" /></button>
                                <button type="button" onClick={() => askDeleteExpense(exp)} className="p-1.5 text-slate-400 hover:text-rose-400 transition cursor-pointer" title="Excluir"><Trash2 className="w-3.5 h-3.5" /></button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* DESPESAS FIXAS */}
            <div className={PANEL}>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <Home className="w-4 h-4 text-blue-400" />
                  <h2 className="text-sm font-bold text-white">Despesas Fixas</h2>
                </div>
                <span className="text-xs font-semibold text-slate-400">
                  Pago: {formatBRL(summary.paidFixed)} de {formatBRL(summary.totalFixed)}
                </span>
              </div>
              <form onSubmit={handleSaveFixed} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-4">
                <input type="text" value={fixedForm.name} onChange={(e) => setFixedForm({ ...fixedForm, name: e.target.value })} placeholder="Aluguel, Luz, Academia…" className={INPUT + ' flex-1 !py-2.5'} />
                <div className="sm:w-44">
                  <input type="text" inputMode="numeric" value={fixedForm.amount} onChange={(e) => setFixedForm({ ...fixedForm, amount: formatInputCurrency(e.target.value) })} placeholder="Valor (R$)" className={INPUT + ' !py-2.5'} />
                  {fixedForm.amount ? <p className="text-[11px] text-blue-300 mt-1">{maskedPreview(fixedForm.amount) || 'R$ 0,00'}</p> : null}
                </div>
                <button type="submit" className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0">
                  <Plus className="w-4 h-4" />
                  <span>{fixedForm.id ? 'Salvar' : 'Adicionar'}</span>
                </button>
              </form>
              {finance.fixedExpenses.length === 0 ? (
                <p className="text-xs text-slate-500">Nenhuma despesa fixa cadastrada.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {finance.fixedExpenses.map((item) => {
                    const paid = (item.paidMonths || []).includes(viewMonth);
                    return (
                      <div key={item.id} className="bg-[#090d16] border border-slate-800/90 rounded-xl px-4 py-3 flex items-center justify-between gap-2">
                        <button type="button" onClick={() => toggleFixedPaid(item.id)} className="flex items-center gap-2 min-w-0 cursor-pointer text-left" title={paid ? 'Marcar como não pago neste mês' : 'Marcar como pago neste mês'}>
                          {paid ? <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0" /> : <Square className="w-4 h-4 text-slate-500 shrink-0" />}
                          <span className={`text-xs font-medium truncate ${paid ? 'line-through text-slate-500' : 'text-white'}`}>{item.name}</span>
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-bold text-white">{formatBRL(item.amountCents)}</span>
                          <button type="button" onClick={() => setFixedForm({ id: item.id, name: item.name, amount: centsToMasked(item.amountCents) })} className="p-1 text-slate-400 hover:text-blue-400 transition cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                          <button type="button" onClick={() => askDeleteFixed(item)} className="p-1 text-slate-400 hover:text-rose-400 transition cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </fieldset>
        )}
      </main>

      {/* EDITAR GASTO */}
      {editId && edit && (
        <Modal onClose={() => setEditId(null)}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2"><Edit2 className="w-4 h-4 text-emerald-400" /><h3 className="text-sm font-bold text-white">Editar gasto</h3></div>
            <button type="button" onClick={() => setEditId(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
          <form onSubmit={handleSaveEdit} className="space-y-3.5">
            <div><label className="block text-[11px] text-slate-400 mb-1">O que foi gasto?</label><input type="text" value={edit.what} onChange={(e) => setE({ what: e.target.value })} className={INPUT} /></div>
            <div><label className="block text-[11px] text-slate-400 mb-1">Onde foi gasto?</label><input type="text" value={edit.where} onChange={(e) => setE({ where: e.target.value })} className={INPUT} /></div>
            <div className="grid grid-cols-2 gap-2.5">
              <div><label className="block text-[11px] text-slate-400 mb-1">Valor total (R$)</label><input type="text" inputMode="numeric" value={edit.amount} onChange={(e) => setE({ amount: formatInputCurrency(e.target.value) })} className={INPUT + ' font-bold !text-emerald-400'} />{edit.amount ? <p className="text-[11px] text-emerald-300 mt-1">{maskedPreview(edit.amount) || 'R$ 0,00'}</p> : null}</div>
              <div><label className="block text-[11px] text-slate-400 mb-1">1ª cobrança (mês)</label><input type="month" value={edit.startMonth} onChange={(e) => setE({ startMonth: e.target.value })} className={INPUT} /></div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Categoria</label>
              <div className="relative">
                <select value={edit.category} onChange={(e) => setE({ category: e.target.value })} className={INPUT + ' appearance-none pr-9 cursor-pointer'}>
                  {allCategories.map((cat) => (<option key={cat} value={cat} className="bg-[#0f172a]">{cat}</option>))}
                </select>
                <ChevronDown className="w-4 h-4 text-emerald-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Forma de pagamento</label>
              <div className="grid grid-cols-3 gap-2">
                {PAYMENT_METHODS.map((m) => (
                  <button key={m.id} type="button" onClick={() => setE({ method: m.id })} className={`py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${edit.method === m.id ? 'bg-emerald-600 border-emerald-500 text-white' : 'bg-[#090d16] border-slate-800 text-slate-400'}`}>{m.label}</button>
                ))}
              </div>
            </div>
            {edit.method === 'credit' && (
              finance.cards.length ? (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Cartão</label>
                    <select value={edit.cardId} onChange={(e) => setE({ cardId: e.target.value })} className={INPUT + ' cursor-pointer'}>
                      {finance.cards.map((c) => (<option key={c.id} value={c.id} className="bg-[#0f172a]">{c.name}</option>))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Parcelas</label>
                    <select value={edit.installments} onChange={(e) => setE({ installments: Number(e.target.value) })} className={INPUT + ' cursor-pointer'}>
                      {Array.from({ length: MAX_INSTALLMENTS_FORM }, (_, i) => i + 1).map((n) => (<option key={n} value={n} className="bg-[#0f172a]">{n === 1 ? '1x (à vista)' : `${n}x`}</option>))}
                    </select>
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-amber-300">Cadastre um cartão antes de usar o crédito.</p>
              )
            )}
            {editError && (
              <p className="text-[11px] text-rose-300 flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{editError}</span>
              </p>
            )}
            <div className="flex items-center justify-end gap-2 pt-3">
              <button type="button" onClick={() => setEditId(null)} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300 transition cursor-pointer">Cancelar</button>
              <button type="submit" className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white transition cursor-pointer">Salvar alterações</button>
            </div>
          </form>
        </Modal>
      )}

      {/* CONFIRMAR LEITURA DE FATURA */}
      {pdfModal && (
        <Modal onClose={() => setPdfModal(null)} maxW="max-w-lg" border="border-purple-500/40">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-purple-400 shrink-0"><Upload className="w-5 h-5" /></div>
            <div>
              <h3 className="text-sm font-bold text-white">Importar fatura</h3>
              <p className="text-[11px] text-slate-400 break-all">{pdfModal.fileName}</p>
            </div>
          </div>

          {pdfModal.error ? (
            <>
              <p className="text-xs text-amber-300 mb-4">{pdfModal.error}</p>
              <div className="flex justify-end"><button type="button" onClick={() => setPdfModal(null)} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300 cursor-pointer">Fechar</button></div>
            </>
          ) : (
            <>
              <p className="text-[11px] text-purple-200 mb-3">
                {pdfModal.invoiceMonth ? (
                  <>Os lançamentos serão adicionados na fatura de <strong>{monthLabel(pdfModal.invoiceMonth)}</strong> (mês detectado no PDF): cada parcela cai no mês dela — uma parcela 2/4 desta fatura cai em {monthShort(pdfModal.invoiceMonth)}, a 3ª no mês seguinte e a 4ª no outro. Em compras parceladas, o total é estimado como parcela × número de parcelas. Confira antes de confirmar.</>
                ) : (
                  <>Não consegui identificar o mês desta fatura no PDF, então os lançamentos serão adicionados considerando que esta é a fatura de <strong>{monthLabel(viewMonth)}</strong> (mês exibido). Em compras parceladas, o total é estimado como parcela × número de parcelas. Confira antes de confirmar.</>
                )}
              </p>
              <div className="mb-3">
                <label className="block text-[11px] text-slate-400 mb-1">Cartão</label>
                <select value={pdfModal.cardId} onChange={(e) => setPdfModal((p) => ({ ...p, cardId: e.target.value }))} className={INPUT + ' !border-purple-500/40 font-semibold cursor-pointer'}>
                  {finance.cards.map((c) => (<option key={c.id} value={c.id} className="bg-[#0f172a]">{c.name}</option>))}
                </select>
              </div>
              {pdfModal.credits?.length > 0 && (
                <div className="mb-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <p className="text-[11px] font-semibold text-emerald-300 mb-1.5">Crédito(s) na fatura — não entram como gasto</p>
                  {pdfModal.credits.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2 text-xs py-0.5">
                      <span className="text-slate-300 min-w-0 truncate">{c.date ? `${c.date} · ` : ''}{c.what}</span>
                      <span className="font-bold text-emerald-300 shrink-0">− {formatBRL(c.amountCents)}</span>
                    </div>
                  ))}
                  <p className="text-[11px] text-slate-400 mt-1.5">
                    Total de gastos: {formatBRL(pdfModal.items.reduce((a, i) => a + i.installmentCents, 0))} · Créditos: {formatBRL(pdfModal.credits.reduce((a, c) => a + c.amountCents, 0))}
                  </p>
                </div>
              )}
              {pdfModal.items.length === 0 && (
                <p className="text-xs text-amber-300 mb-3">Nenhum gasto encontrado nesta fatura — só os créditos acima.</p>
              )}
              <div className="max-h-60 overflow-y-auto bg-[#090d16] border border-slate-800 rounded-xl p-3 mb-4 space-y-2">
                {pdfModal.items.map((item, idx) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 text-xs border-b border-slate-800/70 pb-2 last:border-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="font-semibold text-white truncate">{item.what}</p>
                      <p className="text-[11px] text-slate-400">Parcela {item.currentInstallment}/{item.totalInstallments} de {formatBRL(item.installmentCents)} · {monthShort(pdfModal.invoiceMonth || viewMonth)}{item.collapsed ? ` · ${item.totalInstallments}x agrupadas em um gasto` : ''}</p>
                      {item.refundCents ? (
                        <p className="text-[11px] text-emerald-300">Reembolso de {formatBRL(item.refundCents)} abatido (total {formatBRL(item.refundTotalCents)} → líquido {formatBRL(item.totalCents)}).</p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-bold text-purple-300">{formatBRL(item.totalCents)}</span>
                      <button type="button" onClick={() => setPdfModal((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))} className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-end gap-2">
                <button type="button" onClick={() => setPdfModal(null)} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300 transition cursor-pointer">Cancelar</button>
                <button type="button" onClick={handleConfirmPdf} disabled={!pdfModal.items.length} className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-xs font-bold text-white transition cursor-pointer">Importar {pdfModal.items.length} item(ns)</button>
              </div>
            </>
          )}
        </Modal>
      )}

      {/* ALTERAR / DEFINIR SENHA */}
      {showPassword && (
        <Modal onClose={() => setShowPassword(false)} maxW="max-w-sm">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2"><Lock className="w-4 h-4 text-emerald-400" /><span>{user.hasPassword ? 'Alterar senha' : 'Definir senha'}</span></h3>
            <button type="button" onClick={() => setShowPassword(false)} className="text-slate-400 hover:text-white cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
          <p className="text-xs text-slate-400 mb-3">
            {user.hasPassword
              ? `Conta: ${user.email}. Informe a senha atual para confirmar.`
              : `Sua conta (${user.email}) entra pelo Google. Defina uma senha para também poder entrar com e-mail e senha. Vamos pedir a confirmação do Google.`}
          </p>
          {pwMsg.text && (
            <div className={`mb-3 p-3 rounded-xl border text-xs flex items-start gap-2 ${pwMsg.type === 'success' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-rose-500/10 border-rose-500/30 text-rose-300'}`}>
              {pwMsg.type === 'success' ? <Check className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span>{pwMsg.text}</span>
            </div>
          )}
          <form onSubmit={handleChangePassword} className="space-y-3">
            {user.hasPassword && (
              <div><label className="block text-[11px] text-slate-400 mb-1">Senha atual</label><input type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" className={INPUT} disabled={pwBusy} /></div>
            )}
            <div><label className="block text-[11px] text-slate-400 mb-1">Nova senha (mín. 6 caracteres)</label><input type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" className={INPUT} disabled={pwBusy} /></div>
            <div><label className="block text-[11px] text-slate-400 mb-1">Confirmar nova senha</label><input type="password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} autoComplete="new-password" className={INPUT} disabled={pwBusy} /></div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowPassword(false)} className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer">Fechar</button>
              <button type="submit" disabled={pwBusy} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-bold text-white cursor-pointer">{pwBusy ? 'Salvando…' : 'Salvar senha'}</button>
            </div>
          </form>
          <div className="mt-5 pt-4 border-t border-rose-500/30">
            <p className="text-xs font-bold text-rose-400 mb-1">Zona de risco</p>
            <p className="text-[11px] text-slate-400 mb-3">Excluir a conta apaga seu login e todos os dados financeiros (salário, cartões, gastos e despesas fixas). Não dá para desfazer.</p>
            <button type="button" onClick={() => { setShowPassword(false); openDeleteAccount(); }} className="px-4 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 text-xs font-bold text-rose-400 transition cursor-pointer">
              Excluir minha conta
            </button>
          </div>
        </Modal>
      )}

      {/* EXCLUIR CONTA */}
      {showDeleteAccount && (
        <Modal onClose={() => setShowDeleteAccount(false)} maxW="max-w-sm" border="border-rose-500/40">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2"><Trash2 className="w-4 h-4 text-rose-400" /><span>Excluir minha conta</span></h3>
            <button type="button" onClick={() => setShowDeleteAccount(false)} className="text-slate-400 hover:text-white cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
          <p className="text-xs text-slate-300 mb-3 leading-relaxed">
            Isso apaga <strong className="text-white">permanentemente</strong> sua conta de login ({user.email}) e
            todos os seus dados: salário, cartões, gastos e despesas fixas. Não dá para desfazer.
          </p>
          {delMsg.text && (
            <div className={`mb-3 p-3 rounded-xl border text-xs flex items-start gap-2 ${delMsg.type === 'success' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-rose-500/10 border-rose-500/30 text-rose-300'}`}>
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{delMsg.text}</span>
            </div>
          )}
          <form onSubmit={handleDeleteAccount} className="space-y-3">
            {user.hasPassword ? (
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Digite sua senha atual para confirmar</label>
                <input type="password" value={delPw} onChange={(e) => setDelPw(e.target.value)} autoComplete="current-password" className={INPUT} disabled={delBusy} autoFocus />
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">Sua conta entra pelo Google. Vamos pedir a confirmação do Google para concluir a exclusão.</p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowDeleteAccount(false)} className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer">Cancelar</button>
              <button type="submit" disabled={delBusy} className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-xs font-bold text-white cursor-pointer">{delBusy ? 'Excluindo…' : 'Excluir definitivamente'}</button>
            </div>
          </form>
        </Modal>
      )}

      {/* CONFIRMAÇÃO GENÉRICA */}
      {confirm && (
        <Modal onClose={() => { const c = confirm; setConfirm(null); c.onCancel?.(); }} maxW="max-w-sm" border="border-rose-500/40">
          <h3 className="text-sm font-bold text-white mb-2">{confirm.title}</h3>
          <p className="text-xs text-slate-300 mb-5 leading-relaxed">{confirm.message}</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { const c = confirm; setConfirm(null); c.onCancel?.(); }} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300 cursor-pointer">Cancelar</button>
            <button type="button" onClick={() => { const fn = confirm.onConfirm; setConfirm(null); fn(); }} className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white cursor-pointer">{confirm.confirmLabel || 'Confirmar'}</button>
          </div>
        </Modal>
      )}

      {/* AVISO DE INATIVIDADE */}
      {idleWarning && (
        <Modal onClose={() => setIdleWarning(false)} maxW="max-w-sm" border="border-amber-500/40">
          <h3 className="text-sm font-bold text-white mb-2">Você ainda está aí?</h3>
          <p className="text-xs text-slate-300 mb-5">Por segurança, sua sessão será encerrada em 1 minuto por inatividade.</p>
          <div className="flex justify-end">
            <button type="button" onClick={() => setIdleWarning(false)} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer">Continuar conectado</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
