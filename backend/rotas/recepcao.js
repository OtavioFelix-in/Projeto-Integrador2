// rotas da recepção: abrir, buscar, alterar e cancelar atendimento
const express = require('express');
const banco = require('../banco');
const exigir = require('../exigir');
const { numeroAtendimento, numeroDoAtendimento, soNumeros, dataExiste, validarPaciente, buscarAtendimento, ErroDeRegra, transacao, filtrosHistorico, erroServidor } = require('../apoio');

const rotas = express.Router();

// colunas do paciente que a tela da recepção usa (busca e lista de homônimos devolvem as mesmas)
const COLUNAS_PACIENTE = `id_paciente, nome_completo, cpf, rg, data_nascimento, sexo, telefone,
                          nome_pai, nome_mae, endereco, nao_identificado`;

// atualiza o cadastro do paciente. campo vazio vira null (RG vazio não dá 'duplicado').
// conexao = a da transação em andamento
async function atualizarPaciente(conexao, idPaciente, p) {
  await conexao.query(
    `UPDATE paciente
        SET nome_completo = ?, cpf = ?, rg = ?, data_nascimento = ?, sexo = ?,
            telefone = ?, nome_pai = ?, nome_mae = ?, endereco = ?, nao_identificado = ?
      WHERE id_paciente = ?`,
    [p.nome_completo, p.cpf || null, p.rg || null, p.data_nascimento || null, p.sexo,
     p.telefone || null, p.nome_pai || null, p.nome_mae || null, p.endereco || null,
     p.nao_identificado === true, idPaciente]
  );
}

// acha atendimento em andamento (aberto ou triado) do paciente. só pode ter um por vez.
async function atendimentoEmAndamento(conexao, idPaciente) {
  // em andamento = aberto ou triado. atendido e cancelado não contam.
  const [linhas] = await conexao.query(
    "SELECT id_atendimento FROM atendimento WHERE id_paciente = ? AND status IN ('aberto', 'triado')",
    [idPaciente]
  );
  // devolve o primeiro achado, ou undefined se não tem.
  return linhas[0];
}

// busca paciente por cpf, rg, nome ou nome + nascimento (caixa Buscar paciente).
// a recepção confirma qual é.
rotas.get('/pacientes', exigir('recepcao'), async (req, res) => {
  try {
    const tipo = req.query.tipo;
    const busca = String(req.query.busca || '').trim();
    if (!busca) {
      return res.status(400).json({ erro: 'Digite o que quer buscar.' });
    }

    let filtro, valores;
    if (tipo === 'cpf') {
      filtro = 'cpf = ?';
      valores = [soNumeros(busca)];
    } else if (tipo === 'rg') {
      filtro = 'rg = ?';
      valores = [busca];
    } else if (tipo === 'nome') {
      if (busca.length < 3) {
        return res.status(400).json({ erro: 'Digite pelo menos 3 letras do nome.' });
      }
      // LIKE com % acha o texto em qualquer parte do nome
      filtro = 'nome_completo LIKE ?';
      valores = ['%' + busca + '%'];
    } else if (tipo === 'nome_nascimento') {
      // nome + data de nascimento: separa os homônimos (mesmo nome, pessoas diferentes)
      const nascimento = String(req.query.nascimento || '').trim();
      if (busca.length < 3) {
        return res.status(400).json({ erro: 'Digite pelo menos 3 letras do nome.' });
      }
      if (!dataExiste(nascimento)) {
        return res.status(400).json({ erro: 'Informe a data de nascimento.' });
      }
      filtro = 'nome_completo LIKE ? AND data_nascimento = ?';
      valores = ['%' + busca + '%', nascimento];
    } else {
      return res.status(400).json({ erro: 'Escolha buscar por CPF, RG, nome ou nome e nascimento.' });
    }

    const [linhas] = await banco.query(
      `SELECT ${COLUNAS_PACIENTE}
         FROM paciente
        WHERE ${filtro}
        ORDER BY nome_completo
        LIMIT 20`,
      valores
    );
    res.json(linhas);
  } catch (error) {
    erroServidor(res, error);
  }
});

// abre atendimento. paciente antigo (id_paciente): atualiza o cadastro. novo: cadastra e abre.
// tudo numa transação: se qualquer passo falhar, nada fica gravado pela metade
// (por exemplo, paciente cadastrado e atendimento não aberto)
rotas.post('/atendimentos', exigir('recepcao'), async (req, res) => {
  try {
    const p = req.body;

    // valida os dados. 400 = pedido inválido
    const erro = validarPaciente(p);
    if (erro) {
      return res.status(400).json({ erro });
    }
    // não identificado sem nome: grava 'Não identificado'
    if (p.nao_identificado === true && !p.nome_completo) {
      p.nome_completo = 'Não identificado';
    }

    const resultado = await transacao(async (conexao) => {
      let idPaciente = Number(p.id_paciente) || null;

      if (idPaciente) {
        // paciente escolhido na busca. FOR UPDATE trava a linha dele até o fim da transação:
        // se duas recepcionistas abrirem o mesmo paciente juntas, a segunda espera a primeira
        // terminar e aí enxerga o atendimento dela
        const [achou] = await conexao.query('SELECT id_paciente FROM paciente WHERE id_paciente = ? FOR UPDATE', [idPaciente]);
        if (achou.length === 0) {
          throw new ErroDeRegra(404, 'Paciente não encontrado. Busque de novo.');
        }
        // só pode ter um atendimento em andamento por vez
        const emAndamento = await atendimentoEmAndamento(conexao, idPaciente);
        // já tem: responde 409 com o número dele e para (não cria outro)
        if (emAndamento) {
          throw new ErroDeRegra(409, 'Esse paciente já tem um atendimento em andamento (' + numeroAtendimento(emAndamento.id_atendimento) +
                '). Cancele ou finalize antes de abrir outro.');
        }
        await atualizarPaciente(conexao, idPaciente, p);
      } else {
        // paciente novo com CPF ou RG já cadastrado: manda buscar, não duplica
        const [existe] = await conexao.query('SELECT id_paciente FROM paciente WHERE cpf = ? OR rg = ?', [p.cpf || null, p.rg || null]);
        if (existe.length > 0) {
          throw new ErroDeRegra(409, 'Já existe um paciente com esse CPF ou RG. Use o "Buscar paciente" e clique em "Usar este paciente".');
        }

        // homônimo: mesmo nome e mesma data de nascimento. é raro, mas pode ser outra pessoa,
        // então não bloqueia: devolve os cadastros e a tela pergunta. confirmar_homonimo = a recepção
        // conferiu e é outra pessoa mesmo
        if (p.nao_identificado !== true && p.confirmar_homonimo !== true) {
          const [iguais] = await conexao.query(
            `SELECT ${COLUNAS_PACIENTE} FROM paciente
              WHERE nome_completo = ? AND data_nascimento = ?
              ORDER BY id_paciente LIMIT 20`,
            [p.nome_completo, p.data_nascimento]
          );
          if (iguais.length > 0) {
            throw new ErroDeRegra(409,
              'Já existe paciente com esse nome e essa data de nascimento. Confira abaixo: se for a mesma pessoa, use o cadastro dela.',
              { homonimos: iguais });
          }
        }

        const [novo] = await conexao.query(
          `INSERT INTO paciente (nome_completo, cpf, rg, data_nascimento, sexo, telefone, nome_pai, nome_mae, endereco, nao_identificado)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [p.nome_completo, p.cpf || null, p.rg || null, p.data_nascimento || null, p.sexo,
           p.telefone || null, p.nome_pai || null, p.nome_mae || null, p.endereco || null, p.nao_identificado === true]
        );
        idPaciente = novo.insertId; // id que o banco acabou de criar
      }

      // abre o atendimento (status começa 'aberto'). quem abriu vem da sessão.
      // alerta = sinal grave visto na chegada. a classificação é da enfermagem.
      // motivo_chegada e acompanhante: o que a recepção anotou na chegada
      const [atend] = await conexao.query(
        `INSERT INTO atendimento (id_paciente, id_recepcionista, alerta, motivo_chegada, acompanhante_nome, acompanhante_telefone)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [idPaciente, req.session.usuario.id_usuario, p.alerta === true,
         p.motivo_chegada || null, p.acompanhante_nome || null, p.acompanhante_telefone || null]
      );

      // hora de entrada que o banco gravou (vai no comprovante)
      const [hora] = await conexao.query(
        "SELECT DATE_FORMAT(data_hora_entrada, '%d/%m/%Y %H:%i') AS entrada FROM atendimento WHERE id_atendimento = ?",
        [atend.insertId]
      );

      return {
        id_atendimento: atend.insertId,
        numero_atendimento: numeroAtendimento(atend.insertId),
        entrada: hora[0].entrada
      };
    });

    res.status(201).json(resultado);
  } catch (error) {
    erroServidor(res, error);
  }
});

// consulta atendimentos por numero ou cpf. busca vazia (Ver todos): em andamento.
rotas.get('/atendimentos', exigir('recepcao', 'admin'), async (req, res) => {
  try {
    const tipo = req.query.tipo;
    const busca = String(req.query.busca || '').trim();

    let filtro, valores;
    let ordem = 'a.id_atendimento DESC'; // do mais novo pro mais antigo
    if (busca === '') {
      // em andamento, por ordem de chegada
      filtro = "a.status IN ('aberto', 'triado')";
      valores = [];
      ordem = 'a.data_hora_entrada';
    } else if (tipo === 'numero') {
      const id = numeroDoAtendimento(busca); // 'AT0007' ou '7' -> 7
      if (!id) {
        return res.status(400).json({ erro: 'Digite só o número do atendimento. Ex: 8' });
      }
      filtro = 'a.id_atendimento = ?';
      valores = [id];
    } else if (tipo === 'cpf') {
      filtro = 'p.cpf = ?';
      valores = [soNumeros(busca)];
    } else {
      return res.status(400).json({ erro: 'Escolha buscar por número ou CPF.' });
    }

    // junta atendimento com paciente.
    // espera_min = minutos desde a chegada (a tela só mostra para quem ainda está em andamento)
    const [linhas] = await banco.query(
      `SELECT a.id_atendimento, a.status, a.data_hora_entrada, a.alerta,
              a.motivo_chegada, a.acompanhante_nome, a.acompanhante_telefone,
              TIMESTAMPDIFF(MINUTE, a.data_hora_entrada, NOW()) AS espera_min,
              p.id_paciente, p.nome_completo, p.cpf, p.rg, p.data_nascimento, p.sexo,
              p.telefone, p.nome_pai, p.nome_mae, p.endereco, p.nao_identificado
         FROM atendimento a
         JOIN paciente p ON p.id_paciente = a.id_paciente
        WHERE ${filtro}
        ORDER BY ${ordem}`,
      valores
    );

    // acrescenta o número AT0001 em cada linha antes de mandar pra tela
    res.json(linhas.map(l => ({ ...l, numero_atendimento: numeroAtendimento(l.id_atendimento) })));
  } catch (error) {
    erroServidor(res, error);
  }
});

// altera os dados do paciente de um atendimento.
// também em transação: trocar o paciente, apagar o provisório e atualizar o cadastro é uma coisa só
rotas.put('/atendimentos/:id', exigir('recepcao'), async (req, res) => {
  try {
    const p = req.body;

    const erro = validarPaciente(p);
    if (erro) {
      return res.status(400).json({ erro });
    }
    // não identificado sem nome: grava 'Não identificado'
    if (p.nao_identificado === true && !p.nome_completo) {
      p.nome_completo = 'Não identificado';
    }

    await transacao(async (conexao) => {
      // 404 = não existe. travar = true: enquanto altera, o médico/enfermagem/cancelamento esperam
      const atend = await buscarAtendimento(req.params.id, conexao, true);
      if (!atend) {
        throw new ErroDeRegra(404, 'Atendimento não encontrado.');
      }
      // depois que o médico atendeu (ou foi cancelado), não muda mais
      if (atend.status === 'atendido' || atend.status === 'cancelado') {
        throw new ErroDeRegra(400, 'Atendimento ' + atend.status + ' não pode ser alterado.');
      }

      // não identificado sendo identificado: se CPF/RG já é de outro cadastro, liga o atendimento a ele
      const [atual] = await conexao.query('SELECT nao_identificado FROM paciente WHERE id_paciente = ?', [atend.id_paciente]);
      if (atual[0].nao_identificado && (p.cpf || p.rg)) {
        const [outro] = await conexao.query(
          'SELECT id_paciente FROM paciente WHERE (cpf = ? OR rg = ?) AND id_paciente <> ?',
          [p.cpf || null, p.rg || null, atend.id_paciente]
        );
        if (outro.length > 0) {
          const idCadastro = outro[0].id_paciente;
          const emAndamento = await atendimentoEmAndamento(conexao, idCadastro);
          if (emAndamento) {
            throw new ErroDeRegra(409,
              'Esse paciente já tem outro atendimento em andamento (' + numeroAtendimento(emAndamento.id_atendimento) + ').');
          }
          await conexao.query('UPDATE atendimento SET id_paciente = ? WHERE id_atendimento = ?', [idCadastro, atend.id_atendimento]);
          // o cadastro provisório de "não identificado" ficou sem atendimento: apaga
          await conexao.query(
            'DELETE FROM paciente WHERE id_paciente = ? AND NOT EXISTS (SELECT 1 FROM atendimento WHERE id_paciente = ?)',
            [atend.id_paciente, atend.id_paciente]
          );
          atend.id_paciente = idCadastro; // daqui pra baixo atualiza o cadastro certo
        }
      }

      // grava o que a recepção alterou
      await atualizarPaciente(conexao, atend.id_paciente, p);

      // alerta só muda enquanto espera a triagem (IF mantém o valor antigo nos outros status).
      // motivo da chegada e acompanhante mudam enquanto o atendimento estiver em andamento
      await conexao.query(
        `UPDATE atendimento
            SET alerta = IF(status = 'aberto', ?, alerta),
                motivo_chegada = ?, acompanhante_nome = ?, acompanhante_telefone = ?
          WHERE id_atendimento = ?`,
        [p.alerta === true, p.motivo_chegada || null, p.acompanhante_nome || null,
         p.acompanhante_telefone || null, atend.id_atendimento]
      );
    });

    res.json({ ok: true });
  } catch (error) {
    erroServidor(res, error);
  }
});

// cancela, se o médico ainda não atendeu. o motivo é obrigatório
rotas.patch('/atendimentos/:id/cancelar', exigir('recepcao'), async (req, res) => {
  try {
    const motivo = String((req.body || {}).motivo || '').trim();
    if (!motivo) {
      return res.status(400).json({ erro: 'Informe o motivo do cancelamento.' });
    }
    // a coluna do banco é VARCHAR(200)
    if (motivo.length > 200) {
      return res.status(400).json({ erro: 'O motivo pode ter no máximo 200 caracteres.' });
    }

    const atend = await buscarAtendimento(req.params.id);
    if (!atend) {
      return res.status(404).json({ erro: 'Atendimento não encontrado.' });
    }
    if (atend.status === 'atendido') {
      return res.status(400).json({ erro: 'Atendimento já foi atendido pelo médico, não pode ser cancelado.' });
    }
    if (atend.status === 'cancelado') {
      return res.status(400).json({ erro: 'Atendimento já está cancelado.' });
    }

    // grava quem cancelou, a hora e o motivo. AND status IN (...) evita cancelar se o médico finalizou junto
    const [resultado] = await banco.query(
      `UPDATE atendimento
          SET status = 'cancelado', id_cancelou = ?, data_hora_cancelamento = NOW(), motivo_cancelamento = ?
        WHERE id_atendimento = ? AND status IN ('aberto', 'triado')`,
      [req.session.usuario.id_usuario, motivo, req.params.id]
    );
    // nenhuma linha mudou: o médico finalizou um instante antes
    if (resultado.affectedRows === 0) {
      return res.status(409).json({ erro: 'Esse atendimento acabou de ser finalizado e não pode mais ser cancelado.' });
    }
    res.json({ ok: true });
  } catch (error) {
    erroServidor(res, error);
  }
});

// histórico: atendimentos encerrados (atendidos ou cancelados) de todas as recepcionistas. só leitura.
// filtros na URL: de, ate, numero, status. no máximo 200 linhas
rotas.get('/recepcao/historico', exigir('recepcao', 'admin'), async (req, res) => {
  try {
    // a data filtra pelo encerramento (atendimento ou cancelamento)
    // cancelado antigo, sem essa data, usa a entrada
    const filtros = filtrosHistorico(req.query, 'COALESCE(a.data_hora_atendimento, a.data_hora_cancelamento, a.data_hora_entrada)');
    if (filtros.erro) {
      return res.status(400).json({ erro: filtros.erro });
    }
    const { condicoes, valores } = filtros;
    condicoes.push("a.status IN ('atendido', 'cancelado')");
    if (req.query.status === 'atendido' || req.query.status === 'cancelado') {
      condicoes.push('a.status = ?');
      valores.push(req.query.status);
    }

    // usuario entra 3 vezes: r = quem abriu, m = médico, c = quem cancelou
    // LEFT JOIN em m e c, porque um dos dois fica vazio
    const [linhas] = await banco.query(
      `SELECT a.id_atendimento, a.status, p.nome_completo, p.cpf,
              DATE_FORMAT(a.data_hora_entrada, '%d/%m/%Y %H:%i') AS entrada,
              DATE_FORMAT(COALESCE(a.data_hora_atendimento, a.data_hora_cancelamento), '%d/%m/%Y %H:%i') AS encerrado_em,
              r.nome AS aberto,
              COALESCE(m.nome, c.nome) AS encerrado,
              a.motivo_cancelamento AS motivo
         FROM atendimento a
         JOIN paciente p ON p.id_paciente = a.id_paciente
         JOIN usuario r ON r.id_usuario = a.id_recepcionista
         LEFT JOIN usuario m ON m.id_usuario = a.id_medico
         LEFT JOIN usuario c ON c.id_usuario = a.id_cancelou
        WHERE ${condicoes.join(' AND ')}
        ORDER BY a.id_atendimento DESC
        LIMIT 200`,
      valores
    );

    res.json(linhas.map(l => ({ ...l, numero_atendimento: numeroAtendimento(l.id_atendimento) })));
  } catch (error) {
    erroServidor(res, error);
  }
});

module.exports = rotas;
