// sai do sistema sozinho depois de um tempo sem uso (incluído em todas as telas internas).
// recepção é computador compartilhado: quem sai e esquece a tela aberta não deixa o sistema aberto pra outra pessoa.
// o servidor guarda a sessão por 8 horas, e este arquivo encerra antes se ninguém mexer

(function () {
  // sem login (a própria tela já manda pro login): não faz nada
  if (!sessionStorage.getItem('usuario')) return;

  const LIMITE_MS = 30 * 60 * 1000; // 30 minutos sem usar
  const AVISO_MS = 60 * 1000;       // avisa no último minuto, com o botão Continuar conectado

  let ultimaAtividade = Date.now();
  let avisando = false;
  let caixa = null;     // a caixa de aviso
  let contagem = null;  // o texto "Sua sessão acaba em N s"

  // mexeu no mouse, digitou, clicou, rolou ou tocou: conta como uso.
  // com o aviso aberto, só o botão Continuar conectado renova (senão qualquer esbarrão no mouse escondia o aviso)
  ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach(nome => {
    document.addEventListener(nome, () => {
      if (!avisando) ultimaAtividade = Date.now();
    }, { passive: true });
  });

  // monta a caixa de aviso (textContent, como no resto do sistema)
  function criarCaixa() {
    caixa = document.createElement('div');
    caixa.className = 'aviso-sessao';
    caixa.setAttribute('role', 'alert');

    const titulo = document.createElement('strong');
    titulo.textContent = 'Você ainda está aí?';
    contagem = document.createElement('p');

    const botao = document.createElement('button');
    botao.className = 'botao';
    botao.textContent = 'Continuar conectado';
    botao.addEventListener('click', () => {
      ultimaAtividade = Date.now();
      avisando = false;
      caixa.hidden = true;
    });

    caixa.append(titulo, contagem, botao);
    document.body.appendChild(caixa);
  }

  // acabou o tempo: encerra a sessão no servidor e volta pro login com o motivo
  async function sair() {
    try {
      await fetch('/logout', { method: 'POST' });
    } catch (erro) {
      // servidor fora do ar: sai mesmo assim
    }
    sessionStorage.clear();
    window.location.replace('login.html?motivo=inatividade');
  }

  // confere a cada segundo. compara com a hora (Date.now) em vez de contar segundos,
  // porque o navegador atrasa relógios de aba em segundo plano
  setInterval(() => {
    const parado = Date.now() - ultimaAtividade;
    if (parado >= LIMITE_MS) {
      sair();
    } else if (parado >= LIMITE_MS - AVISO_MS) {
      if (!caixa) criarCaixa();
      avisando = true;
      caixa.hidden = false;
      contagem.textContent = 'Sua sessão acaba em ' + Math.ceil((LIMITE_MS - parado) / 1000) + ' segundos por falta de uso.';
    }
  }, 1000);
})();
