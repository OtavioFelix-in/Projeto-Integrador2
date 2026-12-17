// rotas de login e logout
const express = require('express');
const bcrypt = require('bcryptjs'); // hash da senha
const banco = require('../banco');
const { soNumeros, erroServidor } = require('../apoio');

const rotas = express.Router();

// ===== proteção contra chute de senha =====

// quantas senhas erradas cada CPF e cada IP podem errar antes de ser bloqueado, e por quanto tempo.
// o IP tem limite maior porque vários profissionais podem sair pela mesma rede
const LIMITE_POR_CPF = 5;
const LIMITE_POR_IP = 20;
const JANELA_MS = 15 * 60 * 1000;  // os erros contam por 15 minutos
const BLOQUEIO_MS = 5 * 60 * 1000; // depois de estourar o limite, fica 5 minutos bloqueado

// erros de login em memória: chave (cpf ou ip) -> { erros, desde, bloqueadoAte }
// zera quando o servidor reinicia, igual à sessão
const tentativas = new Map();

// quantos minutos faltam para a chave poder tentar de novo (0 = pode tentar)
function minutosBloqueado(chave) {
  const t = tentativas.get(chave);
  if (!t || !t.bloqueadoAte || t.bloqueadoAte <= Date.now()) return 0;
  return Math.ceil((t.bloqueadoAte - Date.now()) / 60000);
}

// conta um erro. se estourou o limite, bloqueia
function registrarErro(chave, limite) {
  const agora = Date.now();
  let t = tentativas.get(chave);
  // não tem registro, ou o último erro já saiu da janela de 15 minutos: começa de novo
  if (!t || agora - t.desde > JANELA_MS) {
    t = { erros: 0, desde: agora, bloqueadoAte: 0 };
  }
  t.erros++;
  if (t.erros >= limite) {
    t.bloqueadoAte = agora + BLOQUEIO_MS;
    t.erros = 0;
    t.desde = agora;
  }
  tentativas.set(chave, t);
}

// limpa registros velhos de tempos em tempos, para o Map não crescer pra sempre
setInterval(() => {
  const agora = Date.now();
  for (const [chave, t] of tentativas) {
    if (agora - t.desde > JANELA_MS && t.bloqueadoAte <= agora) tentativas.delete(chave);
  }
}, 10 * 60 * 1000).unref(); // unref: esse relógio não segura o servidor ligado

// hash de uma senha qualquer, usado só para gastar o mesmo tempo quando o CPF não existe.
// sem isso, CPF inexistente responderia em 2 ms e CPF existente em 50 ms,
// e dava para descobrir quais CPFs existem só medindo o tempo
const HASH_FALSO = bcrypt.hashSync('senha-que-ninguem-usa', 10);

// login pelo CPF e senha
rotas.post('/login', async (req, res) => {
  try {
    // req.body pode nem existir (pedido sem JSON), e a senha pode vir como objeto ou número
    const corpo = req.body || {};
    const cpf = soNumeros(corpo.cpf);
    const senha = corpo.senha;
    const ip = req.ip;

    // bloqueado por erros demais: nem consulta o banco nem gasta o bcrypt. 429 = muitas tentativas
    const espera = Math.max(minutosBloqueado('cpf:' + cpf), minutosBloqueado('ip:' + ip));
    if (espera > 0) {
      return res.status(429).json({ erro: 'Muitas tentativas. Tente de novo em ' + espera + ' minuto(s).' });
    }

    // sem CPF ou sem senha (texto) nem consulta o banco (o bcrypt quebra se a senha vier vazia)
    if (!cpf || typeof senha !== 'string' || !senha) {
      return res.status(401).json({ erro: 'CPF ou senha inválidos.' });
    }

    // procura o usuário pelo CPF, e só se estiver ativo.
    // o ? é preenchido pelo mysql2 com segurança (evita SQL injection)
    const [linhas] = await banco.query(
      'SELECT * FROM usuario WHERE cpf = ? AND ativo = TRUE',
      [cpf]
    );
    const user = linhas[0]; // undefined se não achou

    // compara a senha digitada com o hash do banco (dá true ou false).
    // se o CPF não existe, compara com o hash falso: gasta o mesmo tempo e o resultado é sempre falso
    const senhaCerta = await bcrypt.compare(senha, user ? user.senha_hash : HASH_FALSO);

    // CPF inexistente e senha errada: mesma mensagem, pra ninguém descobrir quais CPFs existem
    if (!user || !senhaCerta) {
      registrarErro('cpf:' + cpf, LIMITE_POR_CPF);
      registrarErro('ip:' + ip, LIMITE_POR_IP);
      return res.status(401).json({ erro: 'CPF ou senha inválidos.' });
    }

    // acertou: o contador desse CPF volta a zero
    tentativas.delete('cpf:' + cpf);

    // deu certo: guarda na sessão e devolve quem entrou. o hash não vai junto.
    // regenerate cria uma sessão nova (id novo) no momento do login: um id de sessão
    // plantado antes do login por outra pessoa deixa de valer
    const logado = { id_usuario: user.id_usuario, nome: user.nome, perfil: user.perfil };
    req.session.regenerate((erro) => {
      if (erro) {
        return erroServidor(res, erro);
      }
      req.session.usuario = logado;
      res.json(logado);
    });
  } catch (error) {
    erroServidor(res, error);
  }
});

// sair: apaga a sessão no servidor
rotas.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.json({ ok: true });
  });
});

module.exports = rotas;
