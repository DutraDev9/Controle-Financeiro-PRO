// Funções puras do Controle Financeiro (sem React, sem Firebase) — fáceis de testar.
// REGRA DE OURO: todo dinheiro é guardado em CENTAVOS (número inteiro). Nada de float.

export const DEFAULT_CATEGORIES = [
  'Alimentação',
  'Compras',
  'Transporte',
  'Moradia',
  'Lazer',
  'Saúde',
  'Educação',
  'Assinaturas',
  'Outros'
];

export const MAX_INSTALLMENTS = 48;
// Máximo de parcelas oferecido nos formulários (criação e edição unificados).
export const MAX_INSTALLMENTS_FORM = 24;

// ---------- E-mail ----------

// Cadastro só aceita e-mail de provedor conhecido (Gmail, Outlook, Yahoo...).
// E-mail de domínio inventado (ex.: teste@falso.com) nem cria a conta:
// o Firebase aceitaria qualquer endereço com sintaxe válida, e a conta
// ficaria parada sem verificação. Login e Google não passam por aqui,
// então contas que já existem continuam entrando normalmente.
export const ALLOWED_EMAIL_DOMAINS = [
  'gmail.com', 'googlemail.com',
  'outlook.com', 'outlook.com.br',
  'hotmail.com', 'hotmail.com.br',
  'live.com', 'live.com.br',
  'msn.com',
  'yahoo.com', 'yahoo.com.br',
  'icloud.com', 'me.com', 'mac.com',
  'proton.me', 'protonmail.com',
  'aol.com',
  'uol.com.br', 'bol.com.br', 'terra.com.br', 'ig.com.br', 'globo.com',
  'gmx.com', 'mail.com', 'zoho.com', 'yandex.com', 'tutanota.com'
];

export const isAllowedEmailDomain = (email) => {
  const domain = String(email || '').trim().toLowerCase().split('@').pop();
  return ALLOWED_EMAIL_DOMAINS.includes(domain);
};

// ---------- Dinheiro ----------

// REGRA: o que o usuário digita é o valor em REAIS. A vírgula separa os
// centavos e os pontos são só separadores de milhar.
// "5000" -> "5.000" | "50,90" -> "50,90" | "2544,62" -> "2.544,62"
export const formatInputCurrency = (raw) => {
  let s = String(raw || '').replace(/[^\d,]/g, '');
  const comma = s.indexOf(',');
  if (comma !== -1) s = s.slice(0, comma + 1) + s.slice(comma + 1).replace(/,/g, '');
  if (!s) return '';
  const [intPart, decPart] = s.split(',');
  const intFmt = (intPart.replace(/^0+(?=\d)/, '') || '0').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (decPart === undefined) return intFmt;
  return `${intFmt},${decPart.slice(0, 2)}`;
};

// 254462 -> "2.544,62" (para preencher inputs); 0 -> ''
export const centsToMasked = (cents) => {
  const n = Math.round(Number(cents));
  if (!n || n <= 0) return '';
  return (n / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

// "5.000" -> 500000 | "50,90" -> 5090 | "2.544,62" -> 254462
// (a parte inteira é reais; só a vírgula separa os centavos)
export const parseMaskedToCents = (masked) => {
  const s = String(masked || '').replace(/[^\d,]/g, '');
  if (!s) return 0;
  const [intPart = '', decPart = ''] = s.split(',');
  const reais = parseInt(intPart || '0', 10) || 0;
  const cents = parseInt((decPart + '00').slice(0, 2), 10) || 0;
  return reais * 100 + cents;
};

// Prévia formatada do que será salvo, ex.: "5000" -> "R$ 5.000,00"; '' quando zero/vazio
export const maskedPreview = (masked) => {
  const cents = parseMaskedToCents(masked);
  return cents > 0 ? formatBRL(cents) : '';
};

// 254462 -> "R$ 2.544,62"
export const formatBRL = (cents) =>
  ((Number(cents) || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const clampDay = (value, fallback = 1) => {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(31, Math.max(1, n));
};

// ---------- Meses absolutos ("YYYY-MM") ----------

export const ym = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

export const isValidMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));

const monthIndex = (m) => {
  const [y, mo] = m.split('-').map(Number);
  return y * 12 + (mo - 1);
};

export const addMonths = (m, n) => {
  const i = monthIndex(m) + n;
  const y = Math.floor(i / 12);
  return `${y}-${String((i % 12) + 1).padStart(2, '0')}`;
};

// quantos meses de "from" até "to" (positivo se to é depois)
export const diffMonths = (from, to) => monthIndex(to) - monthIndex(from);

export const monthLabel = (m) => {
  const [y, mo] = m.split('-').map(Number);
  const label = new Date(y, mo - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
};

// "2026-11" -> "nov/2026" (curto, para a prévia de importação)
const MONTH_ABBR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const monthShort = (m) => {
  const [y, mo] = m.split('-').map(Number);
  return `${MONTH_ABBR[mo - 1] || '?'}/${y}`;
};

// "2026-11-17" -> Date local (sem bug de fuso horário)
export const parseLocalDate = (str) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
};

export const todayISO = () => {
  const d = new Date();
  return `${ym(d)}-${String(d.getDate()).padStart(2, '0')}`;
};

// ---------- Parcelas (divisão exata em centavos) ----------

// valor da parcela k (1..n); as primeiras "sobras" de centavos vão nas primeiras parcelas
export const installmentAt = (totalCents, n, k) => {
  const base = Math.floor(totalCents / n);
  const rest = totalCents - base * n;
  return base + (k <= rest ? 1 : 0);
};

// soma das primeiras "elapsed" parcelas
export const paidBefore = (totalCents, n, elapsed) => {
  const base = Math.floor(totalCents / n);
  const rest = totalCents - base * n;
  return base * elapsed + Math.min(elapsed, rest);
};

// Em qual mês vence a primeira fatura de uma compra no crédito?
// - compra no dia de fechamento (ou depois) entra na fatura que fecha no mês seguinte;
// - se o vencimento é depois do fechamento, vence no mesmo mês do fechamento; senão, no mês seguinte.
export const firstInvoiceMonth = (card, date = new Date()) => {
  const closingDay = clampDay(card?.closingDay, 1);
  const dueDay = clampDay(card?.dueDay, 10);
  let closing = ym(date);
  if (date.getDate() >= closingDay) closing = addMonths(closing, 1);
  return dueDay > closingDay ? closing : addMonths(closing, 1);
};

// Situação de um gasto em um determinado mês
export const expenseState = (exp, month) => {
  const total = Number(exp.amountCents) || 0;
  const n = Math.max(1, parseInt(exp.installments, 10) || 1);
  const elapsed = diffMonths(exp.startMonth, month);

  if (elapsed < 0) {
    return {
      status: 'scheduled',
      currentInstallment: 0,
      installmentCents: installmentAt(total, n, 1),
      monthlyChargeCents: 0,
      remainingCents: total
    };
  }
  if (elapsed < n) {
    const cents = installmentAt(total, n, elapsed + 1);
    return {
      status: 'active',
      currentInstallment: elapsed + 1,
      installmentCents: cents,
      monthlyChargeCents: cents,
      remainingCents: total - paidBefore(total, n, elapsed)
    };
  }
  return {
    status: elapsed === n ? 'paid' : 'archived', // some do histórico 1 mês depois de quitado
    currentInstallment: n,
    installmentCents: installmentAt(total, n, n),
    monthlyChargeCents: 0,
    remainingCents: 0
  };
};

export const summarize = ({ fixedExpenses, expenses, cards, salaryCents, viewMonth, nowMonth }) => {
  const visible = expenses
    .map((e) => ({ ...e, ...expenseState(e, viewMonth) }))
    .filter((e) => e.status !== 'archived');

  const sum = (arr, pick) => arr.reduce((acc, x) => acc + (pick(x) || 0), 0);

  const totalFixed = sum(fixedExpenses, (f) => f.amountCents);
  const paidFixed = sum(
    fixedExpenses.filter((f) => (f.paidMonths || []).includes(viewMonth)),
    (f) => f.amountCents
  );
  const monthlyInstallments = sum(visible, (e) => e.monthlyChargeCents);
  const remainingAccumulated = sum(visible, (e) => e.remainingCents);
  const committed = totalFixed + monthlyInstallments;

  // Limite usado = o que ainda falta pagar HOJE (não muda ao navegar entre meses)
  const cardUsage = {};
  cards.forEach((c) => {
    cardUsage[c.id] = 0;
  });
  expenses.forEach((e) => {
    if (e.paymentMethod === 'credit' && cardUsage[e.cardId] !== undefined) {
      cardUsage[e.cardId] += expenseState(e, nowMonth).remainingCents;
    }
  });

  return {
    visible,
    totalFixed,
    paidFixed,
    monthlyInstallments,
    remainingAccumulated,
    committed,
    freeBalance: (Number(salaryCents) || 0) - committed,
    cardUsage
  };
};

// ---------- Limite do cartão ----------

// Limite ainda disponível no cartão (em centavos): limite total menos o que
// ainda falta pagar em gastos no crédito (parcelas futuras contam integralmente).
// `excludeExpenseId` ignora um gasto (útil ao editar: o valor antigo não conta).
export const availableLimitCents = (card, expenses, nowMonth, excludeExpenseId = null) => {
  const limit = Number(card?.limitCents) || 0;
  const used = (expenses || [])
    .filter((e) => e.paymentMethod === 'credit' && e.cardId === card?.id && e.id !== excludeExpenseId)
    .reduce((acc, e) => acc + expenseState(e, nowMonth).remainingCents, 0);
  return Math.max(0, limit - used);
};

// Mensagem de erro quando um gasto no crédito passa do limite disponível;
// '' quando cabe no limite (ou quando não é crédito / valor inválido).
export const creditLimitError = (card, expenses, nowMonth, amountCents, excludeExpenseId = null) => {
  if (!card || !(Number(amountCents) > 0)) return '';
  const available = availableLimitCents(card, expenses, nowMonth, excludeExpenseId);
  return Number(amountCents) > available
    ? `Valor acima do limite disponível do cartão ${card.name} (${formatBRL(available)}). Reduza o valor ou pague parte da fatura antes de lançar.`
    : '';
};

// ---------- Relatórios ----------

// Gastos do mês por categoria (soma a parcela do mês de cada gasto visível).
// Devolve [{ category, cents }] ordenado do maior para o menor.
export const spendingByCategory = (visibleExpenses) => {
  const byCategory = {};
  (visibleExpenses || []).forEach((e) => {
    const cents = Number(e.monthlyChargeCents) || 0;
    if (cents <= 0) return;
    byCategory[e.category || 'Outros'] = (byCategory[e.category || 'Outros'] || 0) + cents;
  });
  return Object.entries(byCategory)
    .map(([category, cents]) => ({ category, cents }))
    .sort((a, b) => b.cents - a.cents);
};

// Totais dos últimos `count` meses até `toMonth` (inclusive).
// Devolve [{ month, label, fixed, installments, total }] do mais antigo ao mais recente.
export const monthlyTotals = ({ fixedExpenses, expenses, cards, salaryCents, toMonth, nowMonth, count = 6 }) => {
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const m = addMonths(toMonth, -i);
    const s = summarize({ fixedExpenses, expenses, cards, salaryCents, viewMonth: m, nowMonth });
    out.push({ month: m, label: monthLabel(m), fixed: s.totalFixed, installments: s.monthlyInstallments, total: s.committed });
  }
  return out;
};

// ---------- Estrutura de dados ----------

export const emptyFinance = () => ({
  version: 2,
  salaryCents: 0,
  cards: [],
  customCategories: [],
  fixedExpenses: [],
  expenses: []
});

const toInt = (v, fallback = 0) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : fallback;
};

// Normaliza qualquer documento vindo do Firestore (nunca confia no formato)
export const sanitizeFinance = (raw, nowMonth = ym()) => {
  if (!raw || typeof raw !== 'object') return emptyFinance();
  const arr = (v) => (Array.isArray(v) ? v : []);
  return {
    version: 2,
    salaryCents: Math.max(0, toInt(raw.salaryCents)),
    cards: arr(raw.cards)
      .filter((c) => c && c.id && c.name)
      .map((c) => ({
        id: String(c.id),
        name: String(c.name),
        limitCents: Math.max(0, toInt(c.limitCents)),
        closingDay: clampDay(c.closingDay, 1),
        dueDay: clampDay(c.dueDay, 10)
      })),
    customCategories: arr(raw.customCategories).filter((c) => typeof c === 'string' && c.trim()),
    fixedExpenses: arr(raw.fixedExpenses)
      .filter((f) => f && f.id)
      .map((f) => ({
        id: String(f.id),
        name: String(f.name || 'Despesa'),
        amountCents: Math.max(0, toInt(f.amountCents)),
        paidMonths: arr(f.paidMonths).filter(isValidMonth)
      })),
    expenses: arr(raw.expenses)
      .filter((e) => e && e.id)
      .map((e) => ({
        id: String(e.id),
        what: String(e.what || 'Gasto'),
        where: String(e.where || 'Não informado'),
        amountCents: Math.max(0, toInt(e.amountCents)),
        category: String(e.category || 'Outros'),
        paymentMethod: ['pix', 'debit', 'credit'].includes(e.paymentMethod) ? e.paymentMethod : 'pix',
        cardId: e.cardId ? String(e.cardId) : null,
        installments: Math.min(MAX_INSTALLMENTS, Math.max(1, toInt(e.installments, 1))),
        startMonth: isValidMonth(e.startMonth) ? e.startMonth : nowMonth,
        purchaseDate: e.purchaseDate ? String(e.purchaseDate) : null,
        // Data da linha na fatura (ex.: "01/11") — usada na dedup da importação.
        invoiceDate: e.invoiceDate ? String(e.invoiceDate) : null
      }))
  };
};

// Converte os dados da versão antiga (localStorage, valores em reais e ciclos relativos)
export const migrateLegacy = (old, nowMonth = ym()) => {
  const arr = (v) => (Array.isArray(v) ? v : []);
  return sanitizeFinance(
    {
      salaryCents: Math.round((Number(old?.salary) || 0) * 100),
      cards: arr(old?.cards).map((c) => ({
        ...c,
        limitCents: Math.round((Number(c.limit) || 0) * 100)
      })),
      customCategories: old?.customCategories,
      fixedExpenses: arr(old?.fixedExpenses).map((f) => ({
        ...f,
        amountCents: Math.round((Number(f.amount) || 0) * 100),
        paidMonths: []
      })),
      expenses: arr(old?.expenses).map((e) => ({
        ...e,
        amountCents: Math.round((Number(e.amount) || 0) * 100),
        startMonth: addMonths(nowMonth, Math.trunc(Number(e.startCycle) || 0)),
        purchaseDate: null
      }))
    },
    nowMonth
  );
};

// ---------- Leitor de fatura (texto do PDF) ----------

const IGNORE_LINES = [
  'pagamento recebido',
  'pagamento efetuado',
  'pagamento de fatura',
  'pagamento da fatura',
  'pagamento fatura',
  'pagamentos e créditos',
  'pagamentos e creditos',
  'total da fatura',
  'saldo anterior',
  'saldo restante',
  'pagamento minimo',
  'pagamento mínimo',
  'limite total',
  'limite disponível',
  'limite disponivel',
  'limite utilizado',
  'compras parceladas',
  'fatura parcelada',
  'saque disponível',
  'saque disponivel',
  'saque utilizado',
  'tarifa de saque',
  'parcelamento de fatura',
  'parcele a fatura',
  'lançamentos futuros',
  'lancamentos futuros',
  'encargos',
  'resumo da fatura',
  'vencimento',
  'valor total'
];

// Linhas de juros/taxas nunca são lançamentos (mesmo que tragam um valor em R$)
const IGNORE_MONEY_WORDS = ['juros', 'iof', 'cet', 'multa por atraso', 'juros de mora'];

// Reembolso/estorno/devolução é CRÉDITO, não gasto: o Mercado Pago imprime
// o valor positivo (ex.: "16/11 Reembolso MERCADOLIVRE R$ 7.044,60"), então
// só o nome da linha denuncia. Essas linhas vão para `credits` (exibidas na
// prévia para conferir a reconciliação) e nunca viram despesa.
const REFUND_WORDS = [
  'reembolso',
  'estorno',
  'devolução',
  'devolucao',
  'devolvido',
  'devolvida',
  'crédito devolvido',
  'credito devolvido',
  'pagamento devolvido',
  'ajuste de crédito',
  'ajuste de credito'
];

// Só as seções de consumo/movimentações trazem lançamentos. O resto da fatura
// (resumo, limites, ofertas de parcelamento, juros) não é lido.
// Se nenhuma seção for encontrada (outro banco/layout), lê o texto inteiro
// com as outras proteções (data no início + lista de ignorados).
const CONSUMPTION_START = [
  'detalhes de consumo',
  'movimentações na fatura',
  'movimentacoes na fatura',
  'lançamentos da fatura',
  'lancamentos da fatura',
  'detalhe de consumo',
  'transações',
  'transacoes'
];
const CONSUMPTION_END = [
  'parcele a fatura',
  'lançamentos futuros',
  'lancamentos futuros',
  'compras internacionais',
  'cobranças',
  'cobrancas',
  'teto de juros',
  'datas importantes',
  'opções de pagamento',
  'opcoes de pagamento',
  'limite do cartão',
  'limite do cartao',
  'saques com seu cartão',
  'pagamento mínimo',
  'pagamento minimo',
  'juros e encargos',
  'pagamento em atraso',
  'fale com a gente',
  'declaração anual',
  'declaracao anual',
  'seu cartão de crédito'
];

const MONEY = /(-\s*)?(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})(?!\d)/g;
const LEADING_DATE = /^\s*\d{1,2}\s*[/-]\s*\d{1,2}(?:\s*[/-]\s*\d{2,4})?\s+/;
const LEADING_MONTH =
  /^\s*\d{1,2}\s+(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-zç]*\.?(?:\s+\d{2,4})?\s+/i;
const INSTALLMENT = /parcela\s*(\d{1,2})\s*(?:de|\/)\s*(\d{1,2})|\b(\d{1,2})\s*\/\s*(\d{1,2})\b/i;

// ---------- Mês da fatura (detecção a partir do texto do PDF) ----------

const MONTH_NAMES_FULL = [
  'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'
];

// "novembro" / "nov" / "março" -> 11 / 11 / 3; 0 quando não é mês
const monthNumberFromName = (name) => {
  const n = String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]/g, '');
  const full = MONTH_NAMES_FULL.indexOf(n);
  if (full !== -1) return full + 1;
  const abbr = MONTH_ABBR.indexOf(n);
  return abbr === -1 ? 0 : abbr + 1;
};

// Resolve o ano de um mês sem ano explícito: usa o ano atual, voltando um
// ano quando o mês resultante ficaria no futuro (ex.: importar em jan/2027
// uma fatura "de dezembro" é dezembro/2026, não dezembro/2027).
const resolveInvoiceYear = (month, explicitYear, now) => {
  if (explicitYear) {
    const y = Number(explicitYear);
    return y < 100 ? 2000 + y : y;
  }
  const y = now.getFullYear();
  return month > now.getMonth() + 1 ? y - 1 : y;
};

// Detecta o mês da fatura ("YYYY-MM") a partir do texto do PDF; null quando
// não dá para identificar (o chamador usa o mês exibido como fallback).
// Fontes, em ordem de confiança:
//  1) "fatura de <mês>" — ex.: "Essa é sua fatura de novembro"
//  2) "Emitida em: DD/MM/AAAA" — o mês de emissão é o mês da fatura
//  3) fim do período de consumo — "Consumos de 06/10 a 05/11"
//  4) vencimento — último recurso (em alguns bancos o vencimento cai no mês
//     seguinte ao fechamento, então só vale quando nada acima foi achado)
// Linhas de "Pagamento da fatura de outubro/2026" e "Total da fatura de
// outubro" falam do mês ANTERIOR e nunca valem como mês da fatura.
export const detectInvoiceMonth = (rawText, now = new Date()) => {
  const lines = String(rawText || '').split(/\r?\n/);
  const lower = String(rawText || '').toLowerCase();

  for (const line of lines) {
    const l = line.toLowerCase();
    if (l.includes('pagamento') || l.includes('total')) continue;
    const m = l.match(/fatura\s+(?:de\s+)?([a-zç]{3,9})(?:\s*(?:de|\/)\s*(\d{4}|\d{2}))?/);
    if (m) {
      const mo = monthNumberFromName(m[1]);
      if (mo) return `${resolveInvoiceYear(mo, m[2], now)}-${String(mo).padStart(2, '0')}`;
    }
  }

  const issued = lower.match(/emitid[oa]\s+em:?\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (issued) {
    const mo = Number(issued[2]);
    if (mo >= 1 && mo <= 12) {
      return `${resolveInvoiceYear(mo, issued[3], now)}-${String(mo).padStart(2, '0')}`;
    }
  }

  const period = lower.match(
    /(?:consumos?|per[ií]odo)\s+de\s+\d{1,2}\s*\/\s*\d{1,2}(?:\s*\/\s*(\d{2,4}))?\s+a\s+\d{1,2}\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2,4}))?/
  );
  if (period) {
    const mo = Number(period[2]);
    if (mo >= 1 && mo <= 12) {
      return `${resolveInvoiceYear(mo, period[3] || period[1], now)}-${String(mo).padStart(2, '0')}`;
    }
  }

  const due = lower.match(/(?:vencimento|vence\s+em)\s*:?\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (due) {
    const mo = Number(due[2]);
    if (mo >= 1 && mo <= 12) {
      return `${resolveInvoiceYear(mo, due[3], now)}-${String(mo).padStart(2, '0')}`;
    }
  }

  return null;
};

// Mês da 1ª parcela de um item da fatura: a parcela indicada na fatura cai
// no mês da fatura, então a 1ª parcela é (current - 1) meses antes.
// Ex.: item 2/4 de uma fatura de nov/2026 -> 1ª parcela em out/2026
// (parcela 2 em nov, 3 em dez, 4 em jan); item 12/12 -> 1ª em dez/2025.
export const invoiceStartMonth = (invoiceMonth, currentInstallment) =>
  addMonths(invoiceMonth, -(Math.max(1, parseInt(currentInstallment, 10) || 1) - 1));

// ---------- Colapso de parcelas da mesma compra ----------

const normalizeInvoiceName = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

// O Mercado Pago imprime UMA compra parcelada como N linhas na fatura —
// mesma data, mesmo nome, mesmo valor de parcela, "Parcela 1 de N" até
// "Parcela N de N". Sem colapso, cada linha virava um gasto separado de Nx
// e o limite "em uso" explodia (ex.: 18 linhas de R$ 393,33 viraram 18
// gastos de 18x, R$ 71.083,73 de restante a pagar numa fatura de R$ 1.141,71).
// Regra: agrupa por (data, nome, N) e só colapsa quando o grupo tem
// EXATAMENTE as parcelas 1..N, com valores iguais (a 1ª pode diferir alguns
// centavos por arredondamento). Conjunto incompleto (ex.: só 2/5 e 3/5) ou
// valores divergentes não colapsa — cada linha continua sendo um gasto.
// O item colapsado soma os valores das linhas (total exato da compra) e a
// 1ª parcela cai no mês da fatura (currentInstallment = 1).
export const collapseInstallmentLines = (items) => {
  const groups = new Map();
  items.forEach((item, idx) => {
    if (item.totalInstallments < 2) return;
    const key = `${item.date}|${normalizeInvoiceName(item.what)}|${item.totalInstallments}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ item, idx });
  });
  const collapsedAt = new Map();
  const skip = new Set();
  for (const group of groups.values()) {
    const n = group[0].item.totalInstallments;
    const numbers = group
      .map((g) => g.item.currentInstallment)
      .sort((a, b) => a - b);
    const complete = group.length === n && numbers.every((v, i) => v === i + 1);
    if (!complete) continue;
    const values = group.map((g) => g.item.installmentCents);
    if (Math.max(...values) - Math.min(...values) > 100) continue; // valores divergentes: não é a mesma compra
    const first = group.find((g) => g.item.currentInstallment === 1).item;
    const longest = group.reduce(
      (a, b) => (b.item.what.length > a.what.length ? b.item : a),
      group[0].item
    );
    collapsedAt.set(group[0].idx, {
      ...first,
      what: longest.what,
      installmentCents: first.installmentCents,
      totalCents: values.reduce((a, v) => a + v, 0),
      currentInstallment: 1,
      totalInstallments: n,
      collapsed: true
    });
    group.forEach((g) => {
      if (g.idx !== group[0].idx) skip.add(g.idx);
    });
  }
  return items.map((item, idx) => collapsedAt.get(idx) || item).filter((_, idx) => !skip.has(idx));
};

// ---------- Abatimento de reembolso na compra reembolsada ----------

// Quando um crédito casa com uma compra (mesmo nome e valor próximo ao
// total), a compra foi reembolsada: as parcelas futuras dela NÃO existem
// como compromisso (o banco cancela o plano). O crédito é abatido do total
// da compra e o que sobra vira um gasto único no mês da fatura.
// Ex.: compra 18x total R$ 7.080,00 + reembolso R$ 7.044,60 (99,5%) ->
// gasto único de R$ 35,40 em dez/2026; as 17 parcelas futuras somem.
// Se o crédito cobre o total (líquido <= 0), a compra some da importação.
// Reembolso parcial (menos de 90% do total) NÃO abate: o plano continua e
// o crédito fica só na prévia, como antes — num reembolso parcial o banco
// não cancela as parcelas futuras, só abate o valor na fatura do mês.
const REFUND_MATCH_MIN = 0.9;
const REFUND_MATCH_MAX = 1.05;

const stripRefundWords = (name) =>
  normalizeInvoiceName(name)
    .split(/[^a-z0-9*]+/)
    .filter(
      (w) =>
        w &&
        !['reembolso', 'estorno', 'devolucao', 'devolvido', 'devolvida', 'credito', 'pagamento', 'ajuste'].includes(w)
    )
    .join(' ');

const namesMatch = (a, b) => {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length < 8 || b.length < 8) return false;
  return a.includes(b) || b.includes(a);
};

// Devolve { items, credits }: créditos aplicados somem da lista (já estão
// abatidos no gasto) e os demais continuam só na prévia.
export const applyRefundsToItems = (items, credits) => {
  const pairs = [];
  credits.forEach((credit, ci) => {
    const cname = stripRefundWords(credit.what);
    items.forEach((item, ii) => {
      if (!namesMatch(cname, normalizeInvoiceName(item.what))) return;
      const ratio = credit.amountCents / (item.totalCents || 1);
      if (ratio >= REFUND_MATCH_MIN && ratio <= REFUND_MATCH_MAX) {
        pairs.push({ ci, ii, diff: Math.abs(ratio - 1) });
      }
    });
  });
  pairs.sort((a, b) => a.diff - b.diff);
  const assignedCredit = new Set(); // crédito já vinculado a um gasto (um crédito só abate um gasto)
  const applied = new Map(); // índice do gasto -> { credit, ci }
  for (const { ci, ii } of pairs) {
    if (assignedCredit.has(ci) || applied.has(ii)) continue;
    assignedCredit.add(ci);
    applied.set(ii, { credit: credits[ci], ci });
  }
  const usedCredit = new Set(); // créditos de fato abatidos num gasto que sobreviveu
  const outItems = [];
  items.forEach((item, ii) => {
    const hit = applied.get(ii);
    if (!hit) {
      outItems.push(item);
      return;
    }
    const net = item.totalCents - hit.credit.amountCents;
    if (net <= 0) return; // totalmente reembolsado: o gasto some da importação, mas o crédito continua listado na prévia para conferência
    usedCredit.add(hit.ci);
    outItems.push({
      ...item,
      totalCents: net,
      installmentCents: net,
      currentInstallment: 1,
      totalInstallments: 1,
      collapsed: false,
      refundCents: hit.credit.amountCents,
      refundTotalCents: item.totalCents,
      refundWhat: hit.credit.what,
      refundDate: hit.credit.date || null
    });
  });
  return { items: outItems, credits: credits.filter((_, ci) => !usedCredit.has(ci)) };
};

export const detectCard = (cards, source, fallbackId = '') => {
  const text = String(source || '').toLowerCase();
  let found = cards.find((c) => text.includes(c.name.toLowerCase()));
  if (!found) {
    const brands = [
      [['nubank', 'nu pagamentos'], 'nu'],
      [['mercado pago', 'mercadopago'], 'mercado'],
      [['itau', 'itaú'], 'ita']
    ];
    for (const [keys, part] of brands) {
      if (keys.some((k) => text.includes(k))) {
        found = cards.find((c) => c.name.toLowerCase().includes(part));
        if (found) break;
      }
    }
  }
  return found ? found.id : fallbackId || cards[0]?.id || '';
};

// Devolve { cardId, items, credits, invoiceMonth } — items vazio quando nada foi reconhecido (nunca inventa gastos)
// Cada item traz `date` com a data da linha (ex.: "01/11"), usada na dedup da importação.
// `credits` traz os reembolsos/estornos/valores negativos encontrados (ex.:
// "Reembolso MERCADOLIVRE R$ 7.044,60"): são créditos, não gastos, e por isso
// não entram em `items` — a prévia os exibe separados para a reconciliação.
// `invoiceMonth` é o mês da fatura ("YYYY-MM") detectado no texto do PDF,
// ou null quando não foi possível identificar (o chamador usa o mês exibido).
export const parseInvoiceText = (rawText, fileName, cards, fallbackCardId = '') => {
  const cardId = detectCard(cards, `${fileName} ${rawText}`, fallbackCardId);
  const invoiceMonth = detectInvoiceMonth(rawText);
  const items = [];
  const credits = [];
  const allLines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 4);

  // Restringe a leitura às seções de consumo/movimentações, quando existirem.
  let lines = allLines;
  const startIdx = allLines.findIndex((l) => CONSUMPTION_START.some((kw) => l.toLowerCase().includes(kw)));
  if (startIdx !== -1) {
    let endIdx = allLines.length;
    for (let i = startIdx + 1; i < allLines.length; i++) {
      if (CONSUMPTION_END.some((kw) => allLines[i].toLowerCase().includes(kw))) {
        endIdx = i;
        break;
      }
    }
    lines = allLines.slice(startIdx + 1, endIdx);
  }

  lines.forEach((line, idx) => {
    const lower = line.toLowerCase();
    if (IGNORE_LINES.some((kw) => lower.includes(kw))) return;
    if (IGNORE_MONEY_WORDS.some((kw) => lower.includes(kw))) return;

    // Um lançamento de fatura começa com a data da compra (ex.: "06/09 ..." ou "15 MAR ...").
    // Sem data no início não é lançamento: totais, limites, juros e ofertas ficam de fora.
    const dateMatch = line.match(LEADING_DATE) || line.match(LEADING_MONTH);
    if (!dateMatch) return;
    const dateText = dateMatch[0].trim();

    const matches = [...line.matchAll(MONEY)];
    if (matches.length === 0) return;
    const last = matches[matches.length - 1];
    const installmentCents = parseMaskedToCents(last[2]);
    if (installmentCents <= 0 || installmentCents > 10000000) return;

    let rest = line.slice(0, last.index).replace(LEADING_DATE, '').replace(LEADING_MONTH, '');
    if (!/[A-Za-zÀ-ÿ]/.test(rest)) return;

    let current = 1;
    let total = 1;
    const m = rest.match(INSTALLMENT);
    if (m) {
      const c = parseInt(m[1] || m[3], 10);
      const t = parseInt(m[2] || m[4], 10);
      if (t >= 2 && t <= MAX_INSTALLMENTS && c >= 1 && c <= t) {
        current = c;
        total = t;
        rest = rest.replace(m[0], ' ');
      }
    }

    let what = rest
      .replace(/R\$/g, '')
      .replace(/\s*[-–—]\s*$/, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (what.length < 2) what = 'Consumo no cartão';

    // Reembolso/estorno/devolução ou valor negativo = crédito, não gasto.
    // O valor do reembolso vem positivo no PDF, então só o nome denuncia.
    if (last[1] || REFUND_WORDS.some((kw) => what.toLowerCase().includes(kw))) {
      credits.push({
        id: `pdf-credit-${Date.now()}-${idx}`,
        what: what.slice(0, 45),
        date: dateText,
        amountCents: installmentCents
      });
      return;
    }

    items.push({
      id: `pdf-${Date.now()}-${idx}`,
      what: what.slice(0, 45),
      date: dateText,
      installmentCents,
      totalCents: installmentCents * total,
      currentInstallment: current,
      totalInstallments: total,
      category: 'Compras'
    });
  });

  // Uma compra parcelada pode vir como N linhas (1/N..N/N): colapsa num
  // único gasto. Depois, um reembolso que casa com uma compra abate o total
  // dela (as parcelas futuras de uma compra reembolsada não existem).
  const collapsed = collapseInstallmentLines(items);
  const applied = applyRefundsToItems(collapsed, credits);
  return { cardId, items: applied.items.slice(0, 60), credits: applied.credits.slice(0, 60), invoiceMonth };
};
