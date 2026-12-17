// tela da recepção (recepcao.html). os pedidos vão para backend/rotas/recepcao.js

// ===== login e preparo da tela =====

// quem fez login (o login.js guardou no sessionStorage)
const usuario = JSON.parse(sessionStorage.getItem('usuario'));

// sem login ou com outro perfil, volta pro login
if (!usuario || (usuario.perfil !== 'recepcao' && usuario.perfil !== 'admin')) {
  window.location.replace('login.html');
  throw new Error('sem login');
}

// voltou pelo botão Voltar e não tem mais login: manda pro login
window.addEventListener('pageshow', (evento) => {
  if (evento.persisted && !sessionStorage.getItem('usuario')) {
    window.location.replace('login.html');
  }
});

document.getElementById('nomeUsuario').textContent = usuario.nome;

// admin só olha: esconde a busca e o formulário
const somenteVer = usuario.perfil === 'admin';
if (somenteVer) {
  document.getElementById('caixaBuscarPaciente').hidden = true;
  document.getElementById('formPaciente').hidden = true;
}

// botão Sair
document.getElementById('sair').addEventListener('click', async () => {
  try {
    await fetch('/logout', { method: 'POST' });
  } catch (erro) {
    // servidor fora do ar: sai mesmo assim
  }
  sessionStorage.clear();
  window.location.replace('login.html');
});

// fetch desta tela: se o servidor responder 401 (sessão acabou), volta pro login
async function pedir(url, opcoes) {
  const resposta = await fetch(url, opcoes);
  if (resposta.status === 401) {
    sessionStorage.clear();
    window.location.replace('login.html');
    throw new Error('sessão acabou');
  }
  return resposta;
}

// ===== funções de ajuda =====

// ids dos campos do formulário (iguais às colunas da tabela paciente)
const campos = ['nome_completo', 'cpf', 'rg', 'data_nascimento', 'sexo',
                'telefone', 'nome_pai', 'nome_mae', 'endereco'];

// campos do formulário que são do atendimento (colunas da tabela atendimento): o que a recepção anota na chegada
const camposAtendimento = ['motivo_chegada', 'acompanhante_nome', 'acompanhante_telefone'];

// atendimentos da última consulta (o Alterar pega daqui)
let encontrados = [];

// true depois que a recepção clicou em "É outra pessoa, cadastrar mesmo" (homônimo conferido)
let confirmarHomonimo = false;

// lê o que foi digitado no campo com esse id
function campo(id) {
  return document.getElementById(id).value.trim();
}

// mensagem embaixo do formulário: tipo 'erro' (vermelho) ou 'sucesso' (verde)
function mostrarMensagem(texto, tipo) {
  const p = document.getElementById('mensagem');
  p.textContent = texto;
  p.className = tipo;
}

// "não identificado" marcado: nome e nascimento deixam de ser obrigatórios
function ajustarNaoIdentificado() {
  const marcado = document.getElementById('nao_identificado').checked;
  document.getElementById('nome_completo').required = !marcado;
  document.getElementById('data_nascimento').required = !marcado;
}
document.getElementById('nao_identificado').addEventListener('change', ajustarNaoIdentificado);

// confere o CPF pelos dois dígitos verificadores. é a mesma conta do servidor (cpfValido em backend/apoio.js,
// onde está explicada passo a passo). aqui serve só para avisar na hora, sem esperar o Abrir atendimento.
// quem decide mesmo é o servidor
function cpfValido(cpf) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const digitos = cpf.split('').map(Number);
  function calcularDigito(quantidade) {
    let soma = 0;
    for (let i = 0; i < quantidade; i++) {
      soma += digitos[i] * (quantidade + 1 - i);
    }
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  }
  return calcularDigito(9) === digitos[9] && calcularDigito(10) === digitos[10];
}

// enquanto digita o CPF: quando chega a 11 números e a conta não fecha, avisa embaixo do campo
document.getElementById('cpf').addEventListener('input', () => {
  const cpf = campo('cpf');
  const aviso = document.getElementById('erroCpf');
  if (cpf.length === 11 && !cpfValido(cpf)) {
    aviso.textContent = 'CPF inválido. Confira os números.';
  } else {
    aviso.textContent = '';
  }
});

// o cadastro conferido deixa de valer se a recepção mudar o nome ou a data de nascimento
function esquecerHomonimo() {
  confirmarHomonimo = false;
  document.getElementById('botaoOutraPessoa').hidden = true;
}
document.getElementById('nome_completo').addEventListener('input', esquecerHomonimo);
document.getElementById('data_nascimento').addEventListener('input', esquecerHomonimo);

// volta o formulário para "Novo atendimento"
function limparFormulario() {
  document.getElementById('formPaciente').reset();
  esquecerHomonimo();
  document.getElementById('erroCpf').textContent = '';
  ajustarNaoIdentificado();
  document.getElementById('alerta').disabled = false;
  document.getElementById('idAtendimento').value = '';
  document.getElementById('id_paciente').value = '';
  document.getElementById('avisoCadastro').hidden = true;
  document.getElementById('tituloForm').textContent = 'Novo atendimento';
  document.getElementById('botaoSalvar').textContent = 'Abrir atendimento';
}

// ===== caixa "Buscar paciente" =====

// pacientes da última busca ("Usar este paciente" pega daqui)
let pacientesAchados = [];

// data do banco (1991-03-14) no jeito da tela (14/03/1991)
function dataBr(data) {
  if (!data) return '';
  const [ano, mes, dia] = String(data).slice(0, 10).split('-');
  return dia + '/' + mes + '/' + ano;
}

// "Nome e nascimento" mostra o campo de data ao lado do nome
document.getElementById('tipoBuscaPaciente').addEventListener('change', () => {
  document.getElementById('rotuloNascimento').hidden = campo('tipoBuscaPaciente') !== 'nome_nascimento';
});

// botão Buscar paciente → GET /pacientes (backend/rotas/recepcao.js)
async function buscarPaciente() {
  let endereco = '/pacientes?tipo=' + campo('tipoBuscaPaciente') +
                 '&busca=' + encodeURIComponent(campo('buscaPaciente'));
  if (campo('tipoBuscaPaciente') === 'nome_nascimento') {
    endereco += '&nascimento=' + encodeURIComponent(campo('buscaNascimento'));
  }

  let resposta, dados;
  try {
    resposta = await pedir(endereco);
    dados = await resposta.json();
  } catch (erro) {
    mostrarMensagem('Sem conexão com o servidor. Tente de novo.', 'erro');
    return;
  }

  // o servidor recusou: mostra o motivo na tabela
  if (!resposta.ok) {
    mostrarPacientes([], dados.erro);
    return;
  }
  mostrarPacientes(dados, 'Nenhum paciente encontrado. Se for a primeira vez dele aqui, preencha o formulário abaixo.');
}

// monta a tabela da caixa "Buscar paciente" (usada pela busca e pela lista de homônimos).
// lista vazia: mostra o aviso no lugar das linhas
function mostrarPacientes(lista, aviso) {
  const tbody = document.getElementById('pacientes');
  tbody.innerHTML = '';
  document.getElementById('tabelaPacientes').hidden = false;
  pacientesAchados = lista;

  const dados = lista;
  if (dados.length === 0) {
    const tr = document.createElement('tr');
    celula(tr, aviso).colSpan = 6;
    tbody.appendChild(tr);
    return;
  }

  // uma linha por paciente, com o botão "Usar este paciente"
  dados.forEach((p, i) => {
    const tr = document.createElement('tr');
    celula(tr, p.nome_completo);
    celula(tr, dataBr(p.data_nascimento));
    celula(tr, p.nome_mae || '');
    celula(tr, p.cpf || '');
    celula(tr, p.rg || '');
    const acao = celula(tr, '');
    acao.className = 'botoes';
    const botao = document.createElement('button');
    botao.className = 'botao';
    botao.textContent = 'Usar este paciente';
    botao.addEventListener('click', () => usarPaciente(i));
    acao.appendChild(botao);
    tbody.appendChild(tr);
  });
}

// "Usar este paciente": preenche o formulário e guarda o id dele (não cria cadastro novo)
function usarPaciente(i) {
  const p = pacientesAchados[i];
  limparFormulario();
  campos.forEach(nome => {
    document.getElementById(nome).value = p[nome] || '';
  });
  document.getElementById('nao_identificado').checked = Boolean(p.nao_identificado);
  ajustarNaoIdentificado();
  document.getElementById('id_paciente').value = p.id_paciente;
  document.getElementById('tituloForm').textContent = 'Novo atendimento para ' + p.nome_completo;
  document.getElementById('avisoCadastro').hidden = false;
  mostrarMensagem('', '');
}

document.getElementById('botaoBuscarPaciente').addEventListener('click', buscarPaciente);

// ===== formulário: abrir atendimento ou salvar alteração =====

// botão "Abrir atendimento" (submit do <form id="formPaciente"> no recepcao.html)
// novo → POST /atendimentos | alteração → PUT /atendimentos/:id (backend/rotas/recepcao.js)
document.getElementById('formPaciente').addEventListener('submit', async (evento) => {
  evento.preventDefault(); // não deixa a página recarregar

  // monta o objeto com o que foi digitado em cada campo
  const paciente = {};
  campos.forEach(nome => {
    paciente[nome] = campo(nome);
  });
  camposAtendimento.forEach(nome => {
    paciente[nome] = campo(nome);
  });
  paciente.confirmar_homonimo = confirmarHomonimo;
  paciente.nao_identificado = document.getElementById('nao_identificado').checked;
  paciente.id_paciente = document.getElementById('id_paciente').value; // vazio = paciente novo
  paciente.alerta = document.getElementById('alerta').checked;

  // idAtendimento só tem valor quando veio do Alterar
  const id = document.getElementById('idAtendimento').value;

  // desliga o botão para não enviar duas vezes
  // (evento.submitter é null quando o envio vem do "É outra pessoa", por isso o botão é buscado pelo id)
  const botaoSalvar = document.getElementById('botaoSalvar');
  botaoSalvar.disabled = true;
  document.getElementById('botaoComprovante').hidden = true;

  try {
    const resposta = await pedir(id ? '/atendimentos/' + id : '/atendimentos', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(paciente)
    });
    const dados = await resposta.json();

    // o servidor recusou: mostra o motivo
    if (!resposta.ok) {
      mostrarMensagem(dados.erro, 'erro');
      // já existe paciente com o mesmo nome e nascimento: mostra os cadastros na caixa de busca
      // e libera o botão "É outra pessoa" (a recepção confere e decide)
      if (dados.homonimos) {
        mostrarPacientes(dados.homonimos, '');
        document.getElementById('botaoOutraPessoa').hidden = false;
        document.getElementById('caixaBuscarPaciente').scrollIntoView({ behavior: 'smooth' });
      }
      return;
    }

    if (id) {
      mostrarMensagem('Dados alterados.', 'sucesso');
      buscar();
    } else {
      mostrarMensagem('Atendimento aberto: ' + dados.numero_atendimento, 'sucesso');
      // guarda os dados do comprovante e libera o botão de imprimir
      ultimoComprovante = {
        numero: dados.numero_atendimento,
        nome: paciente.nome_completo || 'Não identificado',
        entrada: dados.entrada
      };
      document.getElementById('botaoComprovante').hidden = false;
    }
    limparFormulario();
  } catch (erro) {
    mostrarMensagem('Sem conexão com o servidor. Tente de novo.', 'erro');
  } finally {
    botaoSalvar.disabled = false;
  }
});

// botão "É outra pessoa, cadastrar mesmo": a recepção conferiu os homônimos e é um paciente diferente.
// marca isso e envia o formulário de novo
document.getElementById('botaoOutraPessoa').addEventListener('click', () => {
  confirmarHomonimo = true;
  document.getElementById('formPaciente').requestSubmit();
});

// botão Limpar
document.getElementById('limpar').addEventListener('click', () => {
  limparFormulario();
  mostrarMensagem('', '');
  document.getElementById('botaoComprovante').hidden = true;
});

// ===== comprovante =====

// dados do último atendimento aberto (o botão Imprimir comprovante usa)
let ultimoComprovante = null;

// preenche o comprovante (que fica escondido no recepcao.html) e abre a impressão.
// no style.css, o @media print esconde a tela e mostra só ele
function imprimirComprovante(c) {
  document.getElementById('compNumero').textContent = c.numero;
  document.getElementById('compNome').textContent = c.nome;
  document.getElementById('compEntrada').textContent = c.entrada;
  document.getElementById('compRecepcionista').textContent = usuario.nome;
  window.print();
}

document.getElementById('botaoComprovante').addEventListener('click', () => {
  imprimirComprovante(ultimoComprovante);
});

// ===== caixa "Consultar atendimento" =====

// cria uma célula com texto puro (textContent: código digitado não roda)
function celula(tr, texto) {
  const td = document.createElement('td');
  td.textContent = texto;
  tr.appendChild(td);
  return td;
}

// etiqueta colorida do status (cores no style.css)
function etiqueta(td, texto, classe) {
  const span = document.createElement('span');
  span.className = 'etiqueta ' + classe;
  span.textContent = texto;
  td.appendChild(span);
}

// minutos de espera no jeito da tela: 42 -> "42 min", 125 -> "2h 05min"
function esperaTexto(minutos) {
  if (minutos < 60) return minutos + ' min';
  return Math.floor(minutos / 60) + 'h ' + String(minutos % 60).padStart(2, '0') + 'min';
}

// data e hora do banco (2026-12-16 14:30:00) no jeito da tela (16/12/2026 14:30)
function dataHoraBr(texto) {
  return dataBr(texto) + ' ' + String(texto).slice(11, 16);
}

// true quando a tabela está no "Ver todos"
let mostrandoTodos = false;

// busca atendimentos → GET /atendimentos (backend/rotas/recepcao.js) e monta a tabela
async function buscar() {
  const busca = mostrandoTodos ? '' : campo('busca');
  if (!busca && !mostrandoTodos) {
    return;
  }

  const botaoBuscar = document.getElementById('botaoBuscar');
  botaoBuscar.disabled = true;
  let resposta, dados;
  try {
    resposta = await pedir('/atendimentos?tipo=' + campo('tipoBusca') + '&busca=' + encodeURIComponent(busca));
    dados = await resposta.json();
  } catch (erro) {
    mostrarMensagem('Sem conexão com o servidor. Tente de novo.', 'erro');
    return;
  } finally {
    botaoBuscar.disabled = false;
  }

  const tbody = document.getElementById('resultado');
  tbody.innerHTML = '';

  // o servidor recusou: mostra o motivo na tabela
  if (!resposta.ok) {
    encontrados = [];
    const tr = document.createElement('tr');
    celula(tr, dados.erro).colSpan = 6;
    tbody.appendChild(tr);
    return;
  }
  encontrados = dados;

  if (encontrados.length === 0) {
    const tr = document.createElement('tr');
    const aviso = mostrandoTodos ? 'Nenhum atendimento em andamento.' : 'Nenhum atendimento encontrado.';
    celula(tr, aviso).colSpan = 6;
    tbody.appendChild(tr);
    return;
  }

  // uma linha por atendimento
  encontrados.forEach((a, i) => {
    const tr = document.createElement('tr');
    celula(tr, a.numero_atendimento);
    celula(tr, a.nome_completo);
    celula(tr, a.data_hora_entrada);
    // espera só faz sentido para quem ainda está em andamento
    const emAndamento = a.status === 'aberto' || a.status === 'triado';
    celula(tr, emAndamento ? esperaTexto(a.espera_min) : '—');
    etiqueta(celula(tr, ''), a.status, 'status-' + a.status);
    const acoes = celula(tr, '');
    acoes.className = 'botoes';

    // Alterar, Cancelar e Comprovante: só para a recepção e enquanto o médico não atendeu
    if (!somenteVer && emAndamento) {
      const comprovante = document.createElement('button');
      comprovante.className = 'botao botao-secundario';
      comprovante.textContent = 'Comprovante';
      comprovante.addEventListener('click', () => imprimirComprovante({
        numero: a.numero_atendimento,
        nome: a.nome_completo,
        entrada: dataHoraBr(a.data_hora_entrada)
      }));
      acoes.appendChild(comprovante);

      const alterar = document.createElement('button');
      alterar.className = 'botao';
      alterar.textContent = 'Alterar';
      alterar.addEventListener('click', () => editar(i));
      acoes.appendChild(alterar);

      const cancelar = document.createElement('button');
      cancelar.className = 'botao botao-secundario';
      cancelar.textContent = 'Cancelar';
      cancelar.addEventListener('click', () => abrirCancelamento(a));
      acoes.appendChild(cancelar);
    }

    tbody.appendChild(tr);
  });
}

// botão Buscar
document.getElementById('botaoBuscar').addEventListener('click', () => {
  mostrandoTodos = false;
  buscar();
});

// botão Ver todos (em andamento: aberto e triado)
document.getElementById('botaoTodos').addEventListener('click', () => {
  mostrandoTodos = true;
  buscar();
});

// botão Alterar: joga os dados no formulário (o salvar vira PUT)
function editar(i) {
  const a = encontrados[i];
  campos.forEach(nome => {
    document.getElementById(nome).value = a[nome] || '';
  });
  camposAtendimento.forEach(nome => {
    document.getElementById(nome).value = a[nome] || '';
  });
  document.getElementById('nao_identificado').checked = Boolean(a.nao_identificado);
  ajustarNaoIdentificado();
  // alerta só muda enquanto espera a triagem
  const alerta = document.getElementById('alerta');
  alerta.checked = Boolean(a.alerta);
  alerta.disabled = a.status !== 'aberto';
  document.getElementById('idAtendimento').value = a.id_atendimento;
  document.getElementById('tituloForm').textContent = 'Alterar ' + a.numero_atendimento;
  document.getElementById('botaoSalvar').textContent = 'Salvar alteração';
  document.getElementById('id_paciente').value = '';
  document.getElementById('avisoCadastro').hidden = true;
  mostrarMensagem('', '');
}

// botão Cancelar: abre o campo do motivo em cima da tabela (o cancelamento só sai depois do Confirmar)
// atendimento que está para cancelar
let cancelando = null;

function abrirCancelamento(a) {
  cancelando = a;
  document.getElementById('tituloCancelar').textContent = 'Cancelar ' + a.numero_atendimento + ' (' + a.nome_completo + ')?';
  document.getElementById('motivoCancelamento').value = '';
  document.getElementById('mensagemCancelar').textContent = '';
  document.getElementById('caixaCancelar').hidden = false;
  document.getElementById('motivoCancelamento').focus();
}

function fecharCancelamento() {
  cancelando = null;
  document.getElementById('caixaCancelar').hidden = true;
}

document.getElementById('voltarCancelar').addEventListener('click', fecharCancelamento);
document.getElementById('confirmarCancelar').addEventListener('click', cancelarAtendimento);

// botão Confirmar cancelamento → PATCH /atendimentos/:id/cancelar (backend/rotas/recepcao.js)
// o corpo leva o motivo, que o servidor exige
async function cancelarAtendimento() {
  // erros do cancelamento aparecem dentro da própria caixa, perto do campo do motivo
  const aviso = document.getElementById('mensagemCancelar');
  aviso.textContent = '';
  const motivo = campo('motivoCancelamento');
  if (!motivo) {
    aviso.textContent = 'Informe o motivo do cancelamento.';
    return;
  }

  const botao = document.getElementById('confirmarCancelar');
  botao.disabled = true;
  try {
    const resposta = await pedir('/atendimentos/' + cancelando.id_atendimento + '/cancelar', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ motivo: motivo })
    });
    const dados = await resposta.json();

    if (!resposta.ok) {
      aviso.textContent = dados.erro;
      return;
    }
    mostrarMensagem('Atendimento cancelado.', 'sucesso');
    fecharCancelamento();
    buscar();
  } catch (erro) {
    aviso.textContent = 'Sem conexão com o servidor. Tente de novo.';
  } finally {
    botao.disabled = false;
  }
}
