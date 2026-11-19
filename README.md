# Controle Financeiro

## Rodar (3 comandos)

```bash
npm install
# preencha o arquivo .env (veja o passo A abaixo)
npm run dev
```

Abra o endereço que o Vite mostrar (normalmente http://localhost:5173).
Para conferir os cálculos: `npm test`. Para gerar a versão de produção: `npm run build`.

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
.env / .env.example      chaves do Firebase
firestore.rules          regras de segurança (colar no Console)
src/main.jsx             entrada
src/App.jsx              telas e fluxo
src/firebase.js          conexão com o Firebase
src/lib/finance.js       cálculos (centavos, parcelas, faturas, leitor de PDF)
src/lib/pdf.js           extração de texto do PDF
src/lib/finance.test.js  testes
```
