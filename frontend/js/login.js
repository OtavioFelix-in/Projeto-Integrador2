// qual tela cada perfil abre (o perfil vem do banco, na resposta do servidor)
const telas = {
  recepcao: 'recepcao.html',
  enfermagem: 'triagem.html',
  medico: 'medico.html',
  admin: 'profissionais.html'
};

// abriu o login (ou voltou pra ele): apaga o login anterior
window.addEventListener('pageshow', () => {
  sessionStorage.clear();
  fetch('/logout', { method: 'POST' }); // apaga a sessão no servidor também
});

// CPF com pontos e traço enquanto digita: 52998224725 -> 529.982.247-25
// o servidor tira os pontos e o traço, então o que vai no pedido continua valendo
document.getElementById('cpf').addEventListener('input', (evento) => {
  const n = evento.target.value.replace(/\D/g, '').slice(0, 11);
  evento.target.value = n
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/^(\d{3})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3-$4');
});

// caixinha "Mostrar a senha": troca o campo entre password (bolinhas) e text
document.getElementById('mostrarSenha').addEventListener('change', (evento) => {
  document.getElementById('senha').type = evento.target.checked ? 'text' : 'password';
});

// avisa quando o Caps Lock está ligado enquanto digita a senha
document.getElementById('senha').addEventListener('keyup', (evento) => {
  document.getElementById('avisoCaps').hidden = !evento.getModifierState('CapsLock');
});

// veio do sessao.js (ficou parado tempo demais): explica por que caiu aqui
if (new URLSearchParams(window.location.search).get('motivo') === 'inatividade') {
  document.getElementById('mensagem').textContent = 'Sessão encerrada por falta de uso. Entre de novo.';
}

// pega o formulário de login do html
const formLogin = document.getElementById('formLogin');

// roda quando clicar em Entrar
formLogin.addEventListener('submit', async (evento) => {
  evento.preventDefault(); // não deixa a página recarregar

  // o que foi digitado nos campos
  const cpf = document.getElementById('cpf').value;
  const senha = document.getElementById('senha').value;

  // desliga o Entrar enquanto o servidor confere, pra não mandar o login duas vezes
  const botaoEntrar = evento.submitter;
  botaoEntrar.disabled = true;

  try {
    // manda pro servidor conferir. quem confere a senha (bcrypt) é o servidor, não a tela
    const resposta = await fetch('/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cpf: cpf, senha: senha })
    });

    // transforma a resposta em objeto: { id_usuario, nome, perfil } ou { erro }
    const dados = await resposta.json();

    // deu erro (401): mostra a mensagem e para aqui
    if (!resposta.ok) {
      document.getElementById('mensagem').textContent = dados.erro;
      return;
    }

    // deu certo: guarda quem entrou (as outras telas leem daqui) e vai pra tela do perfil
    sessionStorage.setItem('usuario', JSON.stringify(dados));
    window.location.href = telas[dados.perfil];
  } catch (erro) {
    // servidor desligado ou sem rede
    document.getElementById('mensagem').textContent = 'Sem conexão com o servidor. Tente de novo.';
  } finally {
    botaoEntrar.disabled = false; // liga o botão de novo
  }
});
