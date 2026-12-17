// arquivo principal: monta o servidor e liga as rotas de cada módulo.
// a conexão com o banco fica em banco.js, as regras em apoio.js,
// o porteiro de perfil em exigir.js e as rotas na pasta rotas/
const express = require('express');      // cria o servidor e as rotas
const path = require('path');            // monta caminho de pasta
const session = require('express-session'); // guarda quem está logado
const crypto = require('crypto');        // gera o segredo da sessão

// lê o .env já aqui, porque a configuração da sessão (abaixo) usa a variável HTTPS.
// o banco.js também lê, e ler duas vezes não atrapalha
process.loadEnvFile(path.join(__dirname, '.env'));

// HTTPS=true no .env quando o sistema estiver atrás de HTTPS (ex: proxy com certificado).
// sem isso o cookie vai por HTTP normal, que é o caso do localhost
const usaHttps = process.env.HTTPS === 'true';

const app = express();

// pasta das telas: sobe uma pasta a partir da backend e entra na frontend
const mapa = path.join(__dirname, '..', 'frontend');

// não conta pra todo mundo que o servidor é Express (o cabeçalho X-Powered-By)
app.disable('x-powered-by');

// atrás de um proxy HTTPS, o IP e o protocolo reais vêm nos cabeçalhos do proxy.
// o bloqueio de login por IP e o cookie seguro dependem disso
if (usaHttps) {
  app.set('trust proxy', 1);
}

// pedido que grava (POST, PUT, PATCH, DELETE) só vale se vier da própria página do sistema.
// o navegador manda o cabeçalho Origin nesses pedidos. se veio de outro site, recusa.
// sem Origin (ferramentas como curl) passa: quem decide o acesso é o login
app.use((req, res, next) => {
  const origem = req.headers.origin;
  if (origem && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    let host = null;
    try {
      host = new URL(origem).host;
    } catch (erro) {
      // Origin ilegível: host fica null e cai na recusa abaixo
    }
    if (host !== req.headers.host) {
      return res.status(403).json({ erro: 'Pedido de origem não permitida.' });
    }
  }
  next();
});

// cabeçalhos de segurança em todas as respostas
app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'DENY');                 // nenhum outro site pode embutir as telas (clickjacking)
  res.setHeader('X-Content-Type-Options', 'nosniff');       // o navegador não "adivinha" o tipo do arquivo
  res.setHeader('Referrer-Policy', 'no-referrer');          // não conta de onde o usuário veio
  // só carrega script, css e imagem do próprio servidor. o 'unsafe-inline' do css é por causa dos
  // style="..." que existem nos html. frame-ancestors 'none' é o mesmo do X-Frame-Options
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
  next();
});

app.use(express.static(mapa)); // serve o html, css e js do frontend
app.use(express.json());       // transforma o json que a tela manda em req.body

// sessão: depois do login o navegador recebe um cookie e o servidor sabe quem é em cada pedido.
// o segredo muda a cada vez que o servidor liga, então reiniciar desloga todo mundo
app.use(session({
  name: 'triamed.sid', // nome do cookie (o padrão connect.sid mostra que é Express)
  secret: crypto.randomBytes(32).toString('hex'),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,      // o js da página não lê o cookie
    sameSite: 'strict',  // o cookie só vai em pedidos feitos a partir do próprio sistema
    secure: usaHttps,    // com HTTPS ligado, o cookie nunca viaja sem criptografia
    maxAge: 8 * 60 * 60 * 1000 // a sessão vale 8 horas (um plantão) e depois pede login de novo
  }
}));

// rotas de cada módulo (os endereços continuam os mesmos: /login, /atendimentos, /painel...)
app.use(require('./rotas/login'));
app.use(require('./rotas/recepcao'));
app.use(require('./rotas/triagem'));
app.use(require('./rotas/medico'));
app.use(require('./rotas/admin'));

// liga o servidor. fica por último, depois de todas as rotas
app.listen(3000, () => {
  console.log('TriaMed rodando em http://localhost:3000');
});
