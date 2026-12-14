# ProFinance — Controle Financeiro

**App ao vivo:** https://profinance-gamma.vercel.app

Aplicativo web de controle financeiro pessoal: salário, cartões de crédito, parcelas e gastos em um só lugar, com os dados sincronizados na nuvem e acesso pelo celular ou pelo computador.

## Funcionalidades

- **Importação de fatura de cartão em PDF** — lê a fatura, detecta o mês dela, agrupa as parcelas da mesma compra em um único gasto, abate estornos e deduplica entre meses: reimportar a mesma fatura (ou importar a do mês seguinte) não duplica compras.
- **Validação de limite** — antes de registrar um gasto no crédito, o app confere o limite disponível do cartão e bloqueia o que passar.
- **Relatórios** — gastos por categoria e evolução dos últimos 6 meses.
- **Login com Google ou e-mail/senha** — cadastro por e-mail exige verificação por link; no primeiro login com Google, um card pede para definir uma senha, para também poder entrar com e-mail e senha.
- **Painel administrativo** — lista de usuários cadastrados, com opção de ver e apagar dados, protegido pelas regras de segurança do Firestore (a permissão de admin não pode ser obtida pelo app).
- **Excluir a própria conta** e **recuperação de senha** pela tela de login.
- **Máscara de valores em reais** nos formulários, com prévia do valor que será salvo.
- **Interface responsiva**, pensada para uso no celular e no desktop.

## Stack

- **React** + **Vite**
- **Tailwind CSS** + **shadcn/ui** (Radix)
- **Firebase** — Authentication (Google e e-mail/senha) e Firestore, com regras de segurança próprias (`firestore.rules`)
- **Vercel** — deploy
- **Testes automatizados** dos cálculos financeiros com o test runner do Node (`npm test`)

## Como rodar localmente

```bash
npm install
# preencha o arquivo .env (veja o passo A abaixo)
npm run dev
```

Abra o endereço que o Vite mostrar (normalmente http://localhost:5173).
Para gerar a versão de produção: `npm run build`.

## Testes

```bash
npm test
```

Roda a suíte de `src/lib/finance.test.js`, que cobre os cálculos de parcelas, o leitor de fatura em PDF, o agrupamento de parcelas, o abatimento de estornos e a deduplicação entre meses.

## Configurar o Firebase (uma vez só)

**A. Chaves no `.env`**
Console do Firebase > engrenagem > Configurações do projeto > Seus apps > app Web > Configuração do SDK.
Copie cada valor para o `.env` (apiKey -> VITE_FIREBASE_API_KEY, e assim por diante).
Depois de salvar o `.env`, pare e inicie de novo o `npm run dev`.

**B. Login**
Authentication > Sign-in method: ative **E-mail/senha** e **Google**.
Authentication > Settings > Authorized domains: confirme que `localhost` (e seu domínio, se publicar) estão na lista.

**C. Banco e regras**
Firestore Database > crie o banco (se ainda não existe).
Aba Regras: apague tudo, cole o conteúdo do arquivo `firestore.rules` e clique em **Publicar**.

**D. Limpeza (importante)**
Se já existem documentos antigos na coleção `users` com ID igual ao e-mail (versão anterior, com campo `password`), **apague todos**.

**E. Virar administrador (opcional)**
1. Entre no app com a sua conta.
2. Console > Authentication > Users: copie o seu **UID**.
3. Firestore > Iniciar coleção `admins` > ID do documento = seu UID > adicione qualquer campo (ex.: `ativo` = true).
4. Recarregue o app: aparecem o selo Admin e a aba Usuários.

## Dados da versão antiga
Ao entrar pela primeira vez, o app importa os dados salvos neste navegador (`cf_data_v5_<seu e-mail>`) para a nuvem e mostra um aviso para você conferir. Crie a conta com o mesmo e-mail antigo (ou entre com o Google).

## Estrutura
```
index.html, vite.config.js, tailwind.config.js, postcss.config.js
components.json          configuração do shadcn/ui
.env / .env.example      chaves do Firebase
firestore.rules          regras de segurança (colar no Console)
firebase.json            configuração do Firebase
src/main.jsx             entrada
src/App.jsx              telas e fluxo
src/index.css            estilos globais e tokens do Tailwind
src/firebase.js          conexão com o Firebase
src/components/ui/dialog.jsx  componente Dialog (shadcn/ui + Radix)
src/lib/finance.js       cálculos (centavos, parcelas, faturas, leitor de PDF)
src/lib/pdf.js           extração de texto do PDF
src/lib/utils.js         utilitário cn() do shadcn/ui
src/lib/finance.test.js  testes dos cálculos
```
