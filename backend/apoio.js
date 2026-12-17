// funções de apoio usadas pelas rotas (regras e coisas que se repetem)
const banco = require('./banco');

// calcula a idade a partir da data de nascimento ('1990-05-10')
// sem data (paciente não identificado) devolve null, e a tela mostra vazio
function idade(dataNascimento) {
  if (!dataNascimento) return null;
  const [ano, mes, dia] = String(dataNascimento).slice(0, 10).split('-').map(Number);
  const hoje = new Date();
  let anos = hoje.getFullYear() - ano;
  // se ainda não chegou o aniversário deste ano, tira 1
  const aindaNaoFezAniversario =
    hoje.getMonth() + 1 < mes ||
    (hoje.getMonth() + 1 === mes && hoje.getDate() < dia);
  if (aindaNaoFezAniversario) anos--;
  return anos;
}

// número que aparece na tela: AT + id com 4 dígitos (7 -> AT0007)
// não fica gravado no banco, é montado a partir do id
function numeroAtendimento(id) {
  return 'AT' + String(id).padStart(4, '0');
}

// deixa só os números (tira ponto e traço do CPF)
function soNumeros(texto) {
  return String(texto || '').replace(/\D/g, '');
}

// confere se o CPF é válido pelos dois dígitos verificadores (os 2 últimos números).
// exemplo com 529.982.247-25:
//   1º dígito: pega os 9 primeiros números (5 2 9 9 8 2 2 4 7) e multiplica por 10, 9, 8... 2
//     5x10 + 2x9 + 9x8 + 9x7 + 8x6 + 2x5 + 2x4 + 4x3 + 7x2 = 295
//     295 dividido por 11 sobra 9 (é o resto, em JS: 295 % 11)
//     se o resto for 0 ou 1, o dígito é 0. senão, o dígito é 11 menos o resto: 11 - 9 = 2  (confere com o 2 do CPF)
//   2º dígito: mesma conta, agora com os 10 primeiros números (inclui o 1º dígito) e pesos 11, 10... 2
//     5x11 + 2x10 + 9x9 + 9x8 + 8x7 + 2x6 + 2x5 + 4x4 + 7x3 + 2x2 = 347
//     347 % 11 = 6, então o dígito é 11 - 6 = 5  (confere com o 5 do CPF)
// recebe só números (usar soNumeros antes)
function cpfValido(cpf) {
  if (!/^\d{11}$/.test(cpf)) return false;

  // 111.111.111-11, 222.222.222-22... passam na conta, mas não existem
  if (/^(\d)\1{10}$/.test(cpf)) return false;

  const digitos = cpf.split('').map(Number);

  // calcula um dígito verificador a partir dos primeiros "quantidade" números.
  // o peso do primeiro número é quantidade + 1 e vai caindo de 1 em 1 até 2
  function calcularDigito(quantidade) {
    let soma = 0;
    for (let i = 0; i < quantidade; i++) {
      soma += digitos[i] * (quantidade + 1 - i);
    }
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  }

  // o 1º dígito vem dos 9 primeiros números (posição 9 do CPF) e o 2º dos 10 primeiros (posição 10)
  return calcularDigito(9) === digitos[9] && calcularDigito(10) === digitos[10];
}

// regras do paciente (e dos dados que a recepção anota no atendimento), usadas ao abrir e ao alterar
// devolve a mensagem de erro, ou null se estiver tudo certo
function validarPaciente(p) {
  // CPF, quando informado, só com os 11 números (sem ponto e traço), que é como a busca procura
  if (p.cpf && !/^\d{11}$/.test(p.cpf)) {
    return 'O CPF precisa ter 11 números, sem ponto e traço.';
  }
  // e precisa ser um CPF que existe (dígitos verificadores)
  if (p.cpf && !cpfValido(p.cpf)) {
    return 'CPF inválido. Confira os números.';
  }
  if (p.sexo && !['M', 'F', 'N'].includes(p.sexo)) {
    return 'Sexo inválido.';
  }
  // telefone do paciente e do acompanhante: com DDD, só números
  if (p.telefone && !/^\d{10,11}$/.test(p.telefone)) {
    return 'Telefone com DDD: 10 ou 11 números, sem espaço e traço.';
  }
  if (p.acompanhante_telefone && !/^\d{10,11}$/.test(p.acompanhante_telefone)) {
    return 'Telefone do acompanhante com DDD: 10 ou 11 números, sem espaço e traço.';
  }
  // limites das colunas do atendimento no banco
  if (String(p.acompanhante_nome || '').length > 150) {
    return 'O nome do acompanhante pode ter no máximo 150 caracteres.';
  }
  if (String(p.motivo_chegada || '').length > 255) {
    return 'O motivo da chegada pode ter no máximo 255 caracteres.';
  }

  // não identificado (chegou sem documento e sem conseguir informar): só o sexo é obrigatório.
  // o atendimento abre na hora e a recepção completa o cadastro depois, pelo Alterar
  if (p.nao_identificado === true) {
    if (!p.sexo) {
      return 'Informe o sexo.';
    }
    return null;
  }

  if (!p.nome_completo || !p.data_nascimento || !p.sexo) {
    return 'Preencha nome, data de nascimento e sexo.';
  }
  // precisa de pelo menos um documento
  if (!p.cpf && !p.rg) {
    return 'Informe o CPF ou o RG.';
  }
  // menor de idade precisa de um responsável
  if (idade(p.data_nascimento) < 18 && !p.nome_pai && !p.nome_mae) {
    return 'Paciente menor de idade: informe o nome do pai ou da mãe.';
  }
  return null;
}

// busca o atendimento pelo id (devolve undefined se não existir).
// dentro de uma transação, passe a conexao dela. travar = true usa FOR UPDATE:
// ninguém mais mexe nesse atendimento até a transação terminar
async function buscarAtendimento(id, conexao = banco, travar = false) {
  const [linhas] = await conexao.query(
    'SELECT * FROM atendimento WHERE id_atendimento = ?' + (travar ? ' FOR UPDATE' : ''),
    [id]
  );
  return linhas[0];
}

// erro de regra de negócio, com o código HTTP que a tela vai receber (400, 404, 409...).
// dá pra usar com throw no meio de uma transação: o erroServidor responde e a transação desfaz
// "extra" são campos a mais na resposta (ex: a lista de homônimos)
class ErroDeRegra extends Error {
  constructor(status, mensagem, extra = {}) {
    super(mensagem);
    this.status = status;
    this.extra = extra;
  }
}

// roda vários comandos do banco como uma coisa só: ou grava tudo, ou não grava nada.
// trabalho recebe a conexão da transação e usa ela no lugar do banco
async function transacao(trabalho) {
  const conexao = await banco.getConnection(); // pega uma conexão do pool só pra essa transação
  try {
    await conexao.beginTransaction();
    const resultado = await trabalho(conexao);
    await conexao.commit(); // deu certo: grava tudo
    return resultado;
  } catch (error) {
    await conexao.rollback(); // deu erro: desfaz tudo o que foi feito
    throw error; // quem chamou decide a resposta (erroServidor)
  } finally {
    conexao.release(); // devolve a conexão pro pool
  }
}

// número do atendimento digitado na busca: '8', '0008' ou 'AT0008' -> 8.
// qualquer outra coisa (abc, 0, -2, 0.8) devolve null. usado em todas as buscas por número
function numeroDoAtendimento(texto) {
  const digitado = String(texto || '').trim();
  if (!/^(AT)?\d{1,9}$/i.test(digitado)) return null;
  const id = Number(digitado.replace(/^AT/i, ''));
  return id === 0 ? null : id;
}

// confere se a data existe de verdade: '2026-02-30' tem o formato certo mas não existe
function dataExiste(texto) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false; // formato do campo de data: 2026-11-23
  const d = new Date(texto + 'T00:00:00Z');
  // o JS arruma data impossível (30/02 vira 02/03), então se mudou é porque não existia
  return !isNaN(d) && d.toISOString().slice(0, 10) === texto;
}

// filtros que as 3 telas de histórico têm em comum: data (de / até) e número do atendimento.
// devolve os pedaços do WHERE e os valores dos ?, ou { erro } se algum filtro estiver errado.
// cada rota acrescenta os filtros só dela.
// colunaData vem do código da rota (nunca da tela), por isso pode ir direto no texto do SQL
function filtrosHistorico(query, colunaData) {
  const condicoes = [];
  const valores = [];
  // String() garante texto mesmo se o endereço mandar o mesmo parâmetro duas vezes
  const de = String(query.de || '').trim();
  const ate = String(query.ate || '').trim();
  const numero = String(query.numero || '').trim();

  // campo vazio = filtro desligado. campo preenchido errado = erro com mensagem
  if (de && !dataExiste(de)) {
    return { erro: 'Data inicial inválida.' };
  }
  if (ate && !dataExiste(ate)) {
    return { erro: 'Data final inválida.' };
  }
  if (de && ate && de > ate) {
    return { erro: 'A data inicial não pode ser depois da data final.' };
  }
  if (de) {
    condicoes.push(colunaData + ' >= ?');
    valores.push(de);
  }
  // "até" pega o dia inteiro: vai até as 23:59:59 daquele dia
  if (ate) {
    condicoes.push(colunaData + ' <= ?');
    valores.push(ate + ' 23:59:59');
  }

  // número do atendimento: campo preenchido errado é erro
  if (numero) {
    const id = numeroDoAtendimento(numero);
    if (!id) {
      return { erro: 'Digite só o número do atendimento. Ex: 8' };
    }
    condicoes.push('a.id_atendimento = ?');
    valores.push(id);
  }
  return { condicoes, valores };
}

// resposta padrão quando algo quebra dentro de uma rota
function erroServidor(res, error) {
  // regra de negócio (ErroDeRegra): não é falha do servidor, só devolve a mensagem com o código dela
  if (error instanceof ErroDeRegra) {
    return res.status(error.status).json({ erro: error.message, ...error.extra });
  }
  console.error(error); // o erro completo aparece no terminal
  // CPF ou RG repetido: o banco recusa por causa do UNIQUE
  if (error.code === 'ER_DUP_ENTRY') {
    return res.status(400).json({ erro: 'Já existe um cadastro com esse CPF ou RG.' });
  }
  res.status(500).json({ erro: 'Erro no servidor.' });
}

module.exports = { idade, numeroAtendimento, numeroDoAtendimento, soNumeros, cpfValido, dataExiste, validarPaciente, buscarAtendimento, ErroDeRegra, transacao, filtrosHistorico, erroServidor };
