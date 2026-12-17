// histórico da recepção: só consulta, sem botões de alterar ou cancelar

// quem fez login (o login.js guardou no sessionStorage)
const usuario = JSON.parse(sessionStorage.getItem('usuario'));

// sem login ou com outro perfil, volta pro login
// (isso só esconde a tela, quem protege de verdade é o servidor)
if (!usuario || (usuario.perfil !== 'recepcao' && usuario.perfil !== 'admin')) {
  window.location.replace('login.html');
  throw new Error('sem login'); // para o resto do código
}

// voltou pelo Voltar e não tem mais login: manda pro login
window.addEventListener('pageshow', (evento) => {
  if (evento.persisted && !sessionStorage.getItem('usuario')) {
    window.location.replace('login.html');
  }
});

// mostra o nome no topo
document.getElementById('nomeUsuario').textContent = usuario.nome;

// botão sair: limpa o login e volta pra tela de entrada
document.getElementById('sair').addEventListener('click', async () => {
  try {
    await fetch('/logout', { method: 'POST' }); // apaga a sessão no servidor
  } catch (erro) {
    // servidor fora do ar: sai mesmo assim
  }
  sessionStorage.clear();
  window.location.replace('login.html');
});

// fetch que volta pro login se a sessão do servidor acabou (ex: reiniciou o node)
async function pedir(url, opcoes) {
  const resposta = await fetch(url, opcoes);
  if (resposta.status === 401) {
    sessionStorage.clear();
    window.location.replace('login.html');
    throw new Error('sessão acabou');
  }
  return resposta;
}

// o servidor manda no máximo 200 linhas (LIMIT 200 na rota)
const LIMITE = 200;

// pega o valor de um campo pelo id, sem espaços nas pontas
function campo(id) {
  return document.getElementById(id).value.trim();
}

// escreve uma mensagem de erro embaixo dos filtros
function mostrarMensagem(texto, tipo) {
  const p = document.getElementById('mensagem');
  p.textContent = texto;
  p.className = tipo; // 'erro' (vermelho), cores no style.css
}

// cria uma célula de tabela com texto.
// textContent mostra como texto puro, então se alguém digitar código no nome ele não roda
function celula(tr, texto) {
  const td = document.createElement('td');
  td.textContent = texto;
  tr.appendChild(td);
  return td;
}

// coloca uma etiqueta colorida dentro da célula (cores no style.css)
function etiqueta(td, texto, classe) {
  const span = document.createElement('span');
  span.className = 'etiqueta ' + classe;
  span.textContent = texto;
  td.appendChild(span);
}

// data de hoje no formato do campo de data (2026-11-23)
function hoje() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// linhas da última busca (o botão Exportar CSV usa)
let ultimosDados = [];

// manda os filtros pro servidor e monta a tabela
async function carregar() {
  // monta o endereço: /recepcao/historico?de=2026-11-23&ate=2026-11-23&numero=&status=
  // o URLSearchParams já protege os caracteres especiais
  const filtros = new URLSearchParams({
    de: campo('de'),
    ate: campo('ate'),
    numero: campo('numero'),
    status: campo('status')
  });

  let resposta, dados;
  try {
    resposta = await pedir('/recepcao/historico?' + filtros);
    dados = await resposta.json();
  } catch (erro) {
    mostrarMensagem('Sem conexão com o servidor. Tente de novo.', 'erro');
    return;
  }

  // limpa a tabela antes de montar de novo
  const tbody = document.getElementById('historico');
  tbody.innerHTML = '';
  mostrarMensagem('', '');

  // o servidor deu erro: avisa em vez de quebrar a tabela
  if (!resposta.ok) {
    ultimosDados = [];
    document.getElementById('total').textContent = '';
    mostrarMensagem(dados.erro, 'erro');
    return;
  }

  ultimosDados = dados;

  // quantos vieram. se bateu no limite, pode ter mais: pede pra filtrar melhor
  let total = dados.length + (dados.length === 1 ? ' atendimento encontrado.' : ' atendimentos encontrados.');
  if (dados.length === LIMITE) {
    total = 'Mostrando os ' + LIMITE + ' mais recentes. Use os filtros para achar os outros.';
  }
  document.getElementById('total').textContent = total;

  if (dados.length === 0) {
    const tr = document.createElement('tr');
    celula(tr, 'Nenhum atendimento encontrado.').colSpan = 9; // ocupa as 9 colunas
    tbody.appendChild(tr);
    return;
  }

  // uma linha por atendimento. campo vazio vira '—'
  dados.forEach(a => {
    const tr = document.createElement('tr');
    celula(tr, a.numero_atendimento);
    celula(tr, a.nome_completo);
    celula(tr, a.cpf || '—');
    celula(tr, a.entrada).className = 'sem-quebra';
    celula(tr, a.encerrado_em || '—').className = 'sem-quebra';
    celula(tr, a.aberto);
    celula(tr, a.encerrado || '—'); // cancelados antes de existir o id_cancelou ficam sem nome
    etiqueta(celula(tr, ''), a.status, 'status-' + a.status);
    celula(tr, a.motivo || '—');
    tbody.appendChild(tr);
  });
}

// Limpar: volta os filtros pro padrão (dia de hoje) e busca de novo
function limpar() {
  document.getElementById('de').value = hoje();
  document.getElementById('ate').value = hoje();
  document.getElementById('numero').value = '';
  document.getElementById('status').value = '';
  carregar();
}

// uma célula do CSV: entre aspas, com aspas duplicadas por dentro.
// texto que começa com = + - @ vira fórmula quando abre no Excel, então ganha um apóstrofo na frente
function celulaCsv(valor) {
  let texto = String(valor === null || valor === undefined ? '' : valor);
  if (/^[=+\-@]/.test(texto)) {
    texto = "'" + texto;
  }
  return '"' + texto.replace(/"/g, '""') + '"';
}

// botão Exportar CSV: baixa o que está na tabela (os filtros e o limite de 200 valem)
function exportarCsv() {
  if (ultimosDados.length === 0) {
    mostrarMensagem('Não há atendimentos para exportar.', 'erro');
    return;
  }
  const titulos = ['Número', 'Paciente', 'CPF', 'Entrada', 'Encerrado em', 'Aberto por', 'Encerrado por', 'Status', 'Motivo do cancelamento'];
  const linhas = [titulos.map(celulaCsv).join(';')]; // ; porque o Excel em português separa por ponto e vírgula
  ultimosDados.forEach(a => {
    linhas.push([a.numero_atendimento, a.nome_completo, a.cpf, a.entrada, a.encerrado_em,
                 a.aberto, a.encerrado, a.status, a.motivo].map(celulaCsv).join(';'));
  });

  // \uFEFF no começo faz o Excel entender os acentos (UTF-8)
  const arquivo = new Blob(['\uFEFF' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(arquivo);
  link.download = 'historico-recepcao-' + hoje() + '.csv';
  link.click();
  URL.revokeObjectURL(link.href);
}

document.getElementById('exportar').addEventListener('click', exportarCsv);
document.getElementById('filtrar').addEventListener('click', carregar);
document.getElementById('limpar').addEventListener('click', limpar);

// ao abrir a tela, já mostra os atendimentos de hoje
limpar();
