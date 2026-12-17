# TriaMed: marca e melhorias

Anotações de 16/12/2026. O sistema se chamava "Pronto Socorro" (nome da matéria). O nome passa a ser **TriaMed**.

Repositório: https://github.com/OtavioFelix-in/Projeto-Integrador2

---

## 1. Marca

### Nome
**TriaMed**: triagem + médico. Curto, fácil de falar na banca e cobre as etapas do fluxo.
Assinatura abaixo do nome, em tamanho pequeno: *Sistema de Atendimento de Pronto Socorro*.

Alternativas que foram consideradas: FilaCerta, Prioriza, ProntoFila.
A fazer: pesquisar rápido se já existe produto com o nome TriaMed.

### Logo
Arquivo: `Downloads/Ícone de Triagem Médica com Relógio.png`

O que ela mostra:
- cruz de saúde azul-marinho: sistema de saúde;
- prancheta com 3 pacientes em lista: a fila de atendimento;
- relógio: tempo de espera e prioridade.

Ajustes necessários antes de usar:
- cortar a margem branca do PNG (o desenho ocupa só o centro);
- o fundo é branco, não transparente. O menu lateral é escuro, então precisa de uma versão com o desenho branco;
- em 16 px (aba do navegador) os detalhes das pessoas e das linhas embolam. O favicon deve ser só a cruz com o relógio, sem a prancheta;
- conferir o azul da logo (parece perto de `#0a2057`) com o do sistema: `--azul-escuro: #0f1e3d` (menu) e `--azul: #1e5bd8` (botões);
- ideal em SVG, para ficar nítido em qualquer tamanho.

Regra de cor: não usar vermelho, laranja, amarelo nem verde na marca. Essas cores são do Manchester e significam urgência no sistema.

### Onde o nome TriaMed entra
- `<title>` das 8 telas HTML (hoje "Pronto Socorro - ...");
- `<h1>Pronto Socorro</h1>` do `login.html`, com a logo ao lado;
- logo no topo do menu lateral das telas;
- favicon (`<link rel="icon">`) em todas as telas;
- título do `README.md` e do `MER.md`;
- relatório da equipe, ficha individual e slides.

---

## 2. Melhorias do sistema (análise do código)

O projeto já está bem organizado: SQL com `?`, bcrypt, perfil conferido no servidor em toda rota, `UPDATE` com conferência de status contra dois profissionais no mesmo atendimento, e painel e fila com atualização automática a cada 30 s.

### 2.1 Falhas de consistência (prioridade alta)

**a) Triagem sem transação** (`backend/rotas/triagem.js`, linhas 102 a 116)
O código faz `UPDATE status='triado'` e só depois `INSERT INTO triagem`. Se o INSERT falhar, o atendimento fica `triado` sem triagem. Ele some da fila da triagem e do painel do médico (o painel usa `JOIN triagem`), e fica travado.
Correção: `getConnection()`, `beginTransaction()`, os dois comandos, `commit()`, e `rollback()` no catch.

**b) Abrir e alterar atendimento em vários comandos soltos** (`backend/rotas/recepcao.js`, linhas 92 a 129 e 210 a 242)
- Se o paciente novo é inserido e o atendimento falha, sobra um paciente órfão.
- No Alterar, o código troca o `id_paciente`, apaga o cadastro provisório e atualiza o paciente em passos separados. Uma falha no meio deixa tudo pela metade.
Correção: transação, no mesmo padrão do item (a).

**c) "Um atendimento em andamento por paciente" só é conferido no código** (`recepcao.js`, linha 99)
Duas recepcionistas abrindo o mesmo paciente no mesmo segundo passam as duas pela checagem.
Correção: fazer a checagem dentro da transação com `SELECT ... FOR UPDATE` no paciente, ou criar uma regra no banco.

### 2.2 Segurança

- **Login sem limite de tentativas** (`rotas/login.js`): dá para chutar senhas. Contador por CPF ou IP com bloqueio de alguns minutos, em memória.
- **Sessão não é renovada no login**: falta `req.session.regenerate()` antes de gravar o usuário (session fixation). São 3 linhas.
- **`MemoryStore` do express-session**: avisa no terminal que não serve para produção e vaza memória. Aceitável no trabalho, citar como limitação conhecida.
- **Admin não redefine senha nem edita profissional**: hoje o único caminho para quem esquece a senha é o banco. A senha mínima é 6 caracteres.
- **Cabeçalhos de segurança e limite de corpo**: `helmet` e `express.json({ limit: '100kb' })`.
- **CPF só confere 11 dígitos**: não valida o dígito verificador. Uma função em `apoio.js` pega erro de digitação.
- **`LIKE` com `%` e `_` digitados**: quem busca por `%` recebe tudo. Menor, mas fácil de escapar.

### 2.3 Regras de negócio e fluxo

- **Dois médicos podem abrir o mesmo paciente**: o conflito só aparece ao finalizar, depois de o segundo ter escrito o diagnóstico. Um status `em_atendimento` no "Chamar" resolveria (mexe no banco, na rota e na tela).
- **Triagem não pode ser corrigida**: se a classificação foi errada, não há volta. Poderia permitir editar enquanto o status é `triado`.
- **Sem trilha de auditoria**: o Alterar sobrescreve os dados do paciente sem guardar o que mudou nem quem mudou.
- **Triagem sem avisos**: temperatura acima de 40 °C ou batimentos acima de 150 com classificação 5 poderiam gerar um aviso (só aviso, a decisão é da enfermagem).
- **Sem tempo de espera**: mostrar "esperando há X min" na fila e no painel e destacar quem passou do tempo-alvo do Manchester: vermelho imediato, laranja 10 min, amarelo 60, verde 120, azul 240. Combina com o relógio da logo.

### 2.4 Banco e qualidade do código

- **Faltam índices** em `atendimento(status)` e `atendimento(data_hora_entrada)`. Filas e históricos filtram por eles.
- **Sem testes**: `npm test` é o placeholder. Testar `idade`, `numeroDoAtendimento`, `dataExiste` e `validarPaciente` (funções puras de `apoio.js`) com `node:test`, que já vem no Node.
- **`.env` ausente derruba o servidor com erro pouco claro**: trocar por mensagem "copie o .env.example".
- **Porta 3000 fixa** em `server.js`: usar `process.env.PORT || 3000`.
- **Tela de indicadores para o admin**: atendimentos do dia, tempo médio de espera, distribuição por cor.

---

## 3. Ordem sugerida

1. Marca: trocar o nome para TriaMed e colocar a logo (login, menu, favicon, `<title>`).
2. Transação na triagem (2.1a), depois reaproveitar nos itens 2.1b e 2.1c.
3. Limite de tentativas e `regenerate` no login.
4. Tempo de espera por cor de Manchester.
5. Testes de `apoio.js` com `node:test`.
6. Índices no `bd/create_table.sql`.

Observação: antes de mexer em `recepcao.js` (2.1b e 2.1c), commitar ou revisar as alterações ainda não commitadas em `backend/rotas/admin.js`, `backend/rotas/recepcao.js` e `frontend/js/recepcao.js`.
