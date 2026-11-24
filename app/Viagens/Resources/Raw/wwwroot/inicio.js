'use strict';

// Tela inicial: as viagens (a que está acontecendo primeiro, depois as próximas e as que já passaram),
// criar uma viagem nova e importar o arquivo de uma viagem (o .json que o Claude monta a partir da planilha).

const raiz = document.getElementById('inicio');
const E = { dados: null, resumo: null, colando: false, confirmarSair: false, ocupado: false };

async function carregar() {
	try {
		E.dados = await chamar('Inicio');
	} catch (e) {
		E.dados = { erro: String(e && e.message || e), viagens: [] };
	}
	desenhar();
}
window.atualizar = carregar;

// ---------- Desenho ----------

function ordenar(viagens) {
	const peso = v => ({ durante: 0, antes: 1, '?': 2, depois: 3 })[faseDaViagem(v).fase];
	return viagens.slice().sort((a, b) => peso(a) - peso(b)
		|| (faseDaViagem(a).fase === 'depois' ? (b.inicio || '').localeCompare(a.inicio || '') : (a.inicio || '').localeCompare(b.inicio || '')));
}

function cartao(v) {
	const f = faseDaViagem(v);
	const total = ehData(v.inicio) && ehData(v.fim) ? diasEntre(v.inicio, v.fim) + 1 : null;
	let quando = '';
	if (f.fase === 'antes') quando = `<b>${f.faltam}</b>${f.faltam === 1 ? 'dia' : 'dias'} para ir`;
	else if (f.fase === 'durante') quando = `<b>Em viagem</b>volta ${dm(v.fim)}`;
	else if (f.fase === 'depois') quando = `<b>${(v.inicio || '').slice(0, 4)}</b>concluída`;
	const destinos = (v.destinos || []).join(' · ');
	return `<button class="trip${f.fase === 'durante' ? ' live' : ''}${f.fase === 'depois' ? ' past' : ''}" data-abrir="${esc(v.id)}" data-nome="${esc(v.nome)}">
		<span class="brand-mark small" lang="ja" aria-hidden="true">${esc(v.marca || (v.nome || '?').trim().charAt(0).toUpperCase())}</span>
		<span style="min-width:0"><h3>${esc(v.nome)}</h3><span class="sub">${ehData(v.inicio) ? `${dma(v.inicio)} a ${dma(v.fim)}${total ? ` · ${plural(total, 'dia', 'dias')}` : ''}` : ''}${destinos ? `<br>${esc(destinos)}` : ''}</span></span>
		<span class="when">${quando}</span></button>`;
}

function painelImportacao() {
	if (E.resumo) {
		const r = E.resumo, c = r.contagens || {};
		const partes = [['dias', 'dias do roteiro'], ['hospedagens', 'hospedagens'], ['transportes', 'trechos de transporte'], ['pendencias', 'pendências'], ['gastos', 'gastos']];
		return `<div class="panel import-box">
			<h3>Importar ${esc(r.nome)}</h3>
			<p class="form-hint" style="margin:4px 0 10px">${r.arquivo ? `${esc(r.arquivo)} · ` : ''}${dma(r.inicio)} a ${dma(r.fim)} · id <span class="mono">${esc(r.id)}</span></p>
			<ul class="summary">${partes.map(([k, rotulo]) => `<li>${c[k] === null || c[k] === undefined ? `<span style="color:var(--muted)">Sem ${rotulo} no arquivo${r.existe ? ': os atuais ficam como estão' : ''}</span>` : `<b>${c[k]}</b> ${rotulo}`}</li>`).join('')}</ul>
			${r.existe ? `<p class="offline" style="margin-top:12px">Esta viagem já existe no app. O que veio no arquivo substitui o que está lá, parte por parte: os dias do arquivo substituem todos os dias atuais, e assim por diante.</p>` : ''}
			<div class="form-actions" style="margin-top:14px"><button class="btn primary" data-acao="confirmar-importacao" ${E.ocupado ? 'disabled' : ''}>${r.existe ? 'Substituir' : 'Importar'}</button><button class="btn ghost" data-acao="cancelar-importacao">Cancelar</button></div>
		</div>`;
	}
	if (E.colando) {
		return `<div class="panel import-box">
			<h3>Colar o texto do arquivo</h3>
			<p class="form-hint" style="margin:4px 0 10px">Cole o JSON inteiro da viagem, como o Claude entrega.</p>
			<textarea id="colado" aria-label="Texto do arquivo da viagem" placeholder='{ "versaoFormato": 1, "id": "…", "viagem": { … } }'></textarea>
			<div class="form-actions" style="margin-top:10px"><button class="btn primary" data-acao="conferir-colado" ${E.ocupado ? 'disabled' : ''}>Conferir</button><button class="btn ghost" data-acao="cancelar-importacao">Cancelar</button></div>
		</div>`;
	}
	return '';
}

function desenhar() {
	const d = E.dados;
	if (!d) { raiz.innerHTML = '<div class="notice"><h2>Carregando as viagens</h2></div>'; return; }
	const viagens = ordenar(d.viagens || []);
	const lista = viagens.length
		? `<div class="trips">${viagens.map(cartao).join('')}</div>`
		: d.erro
			? `<div class="notice" style="margin:24px auto"><h2>Não deu para ler as viagens</h2><p>${esc(d.erro)}</p><button class="btn" data-acao="recarregar">Tentar de novo</button></div>`
			: `<div class="notice" style="margin:24px auto"><h2>Nenhuma viagem ainda</h2><p>Crie a primeira ou importe o arquivo que o Claude montou a partir da sua planilha.</p></div>`;
	raiz.innerHTML = `
		${d.doCache ? '<p class="offline">Sem conexão: mostrando o que está guardado no aparelho.</p>' : ''}
		<h2>Viagens</h2>
		${lista}
		<h2>Nova viagem</h2>
		<div class="home-actions">
			<button class="primary" data-acao="nova">Criar viagem<small>Nome, datas e moeda; o resto você preenche no app</small></button>
			<button data-acao="arquivo">Importar arquivo<small>O .json da viagem, salvo no aparelho</small></button>
			<button data-acao="colar">Colar texto<small>O mesmo arquivo, copiado do chat</small></button>
		</div>
		${painelImportacao()}
		<div class="foot">
			<span>${d.conta ? `Conectado como ${esc(d.conta)}` : ''}${d.versao ? ` · versão ${esc(d.versao)}` : ''}</span>
			<button class="btn ghost small ${E.confirmarSair ? 'danger' : ''}" data-acao="sair">${E.confirmarSair ? 'Confirmar: sair da conta' : 'Sair da conta'}</button>
		</div>`;
}

// ---------- Nova viagem ----------

function novaViagem() {
	abrirFolha({
		titulo: 'Nova viagem',
		valores: { moedaCasa: 'BRL', moedaLocal: 'BRL', fusoOrigem: 'America/Sao_Paulo', fusoDestino: 'America/Sao_Paulo', gerarDias: true },
		campos: [
			{ chave: 'nome', rotulo: 'Nome da viagem', obrigatorio: true, exemplo: 'Ex.: Viagem ao Chile' },
			{ chave: 'inicio', rotulo: 'Saída de casa', tipo: 'data', obrigatorio: true },
			{ chave: 'fim', rotulo: 'Volta para casa', tipo: 'data', obrigatorio: true },
			{ chave: 'destinos', rotulo: 'Cidades, na ordem', tipo: 'lista', exemplo: 'Santiago, Valparaíso, Atacama', dica: 'Separadas por vírgula.' },
			{ chave: 'marca', rotulo: 'Marca (até 3 letras)', exemplo: 'CL', largura: 'c2', dica: 'Aparece no ícone da viagem.' },
			{ chave: 'moedaCasa', rotulo: 'Moeda de casa', tipo: 'opcoes', opcoes: todasAsMoedas, largura: 'c2' },
			{ chave: 'moedaLocal', rotulo: 'Moeda do destino', tipo: 'opcoes', opcoes: todasAsMoedas, largura: 'c2' },
			{ chave: 'cotacao', rotulo: 'Cotação: 1 unidade da moeda do destino, em moeda de casa', tipo: 'numero', exemplo: '0,0318',
				dica: 'Ex.: 1 iene = 0,0318 real; 1 dólar = 5,40. Dá para mudar depois.' },
			{ chave: 'fusoOrigem', rotulo: 'Fuso de casa', tipo: 'opcoes', opcoes: todosOsFusos },
			{ chave: 'fusoDestino', rotulo: 'Fuso do destino', tipo: 'opcoes', opcoes: todosOsFusos },
			{ chave: 'gerarDias', rotulo: 'Criar um dia no roteiro para cada data', tipo: 'sim' },
		],
		aoSalvar: async v => {
			if (v.fim < v.inicio) { aviso('A volta precisa ser depois da saída.'); return false; }
			const ano = v.inicio.slice(0, 4);
			const base = slug(v.nome) || 'viagem';
			const id = (base.includes(ano) ? base : `${base}-${ano}`).slice(0, 60);
			const mesmaMoeda = v.moedaLocal === v.moedaCasa;
			const viagem = {
				nome: v.nome, inicio: v.inicio, fim: v.fim, destinos: v.destinos, marca: (v.marca || '').slice(0, 3),
				moedaCasa: v.moedaCasa, moedaLocal: v.moedaLocal, cotacao: mesmaMoeda ? 1 : v.cotacao, cotacaoFonte: '',
				fusoOrigem: v.fusoOrigem, fusoDestino: v.fusoDestino, formasPagamento: ['Dinheiro', 'Cartão'], cidades: {},
			};
			const dias = [];
			if (v.gerarDias) for (let d = v.inicio; d <= v.fim && dias.length < 400; d = somarDias(d, 1)) dias.push({ data: d, local: '', cidades: [], roteiro: '', alimentacao: '', anotacoes: '', checkInOut: '' });
			const r = await chamar('CriarViagem', jsonAscii({ versaoFormato: 1, id, viagem, dias, hospedagens: [], transportes: [], pendencias: [], gastos: [] }));
			if (!avisoGravacao(r, 'Viagem criada.')) return false;
			await carregar();
			chamar('Abrir', jsonAscii({ id: r.id, nome: v.nome }));
			return true;
		},
	});
}

// ---------- Importação ----------

async function aposLeitura(r) {
	E.ocupado = false;
	if (r && r.ok) { E.resumo = r; E.colando = false; }
	else if (r && r.erro) aviso(r.erro);
	desenhar();
	if (E.resumo) raiz.querySelector('.import-box')?.scrollIntoView({ block: 'center' });
}

async function confirmarImportacao() {
	E.ocupado = true; desenhar();
	const r = await chamar('ConfirmarImportacao');
	E.ocupado = false;
	if (!avisoGravacao(r, `${(r && r.nome) || 'Viagem'} importada.`)) { desenhar(); return; }
	E.resumo = null;
	await carregar();
	chamar('Abrir', jsonAscii({ id: r.id, nome: r.nome || 'Viagem' }));
}

// ---------- Eventos ----------

raiz.addEventListener('click', async ev => {
	const b = ev.target.closest('button');
	if (!b) return;
	if (b.dataset.acao !== 'sair' && E.confirmarSair) { E.confirmarSair = false; desenhar(); }
	if (b.dataset.abrir) { chamar('Abrir', jsonAscii({ id: b.dataset.abrir, nome: b.dataset.nome })); return; }
	switch (b.dataset.acao) {
		case 'recarregar': E.dados = null; desenhar(); carregar(); break;
		case 'nova': novaViagem(); break;
		case 'arquivo': E.ocupado = true; aposLeitura(await chamar('EscolherArquivo')); break;
		case 'colar': E.colando = true; E.resumo = null; desenhar(); document.getElementById('colado')?.focus(); break;
		case 'conferir-colado': {
			const texto = document.getElementById('colado')?.value || '';
			if (!texto.trim()) { aviso('Cole o texto do arquivo.'); return; }
			E.ocupado = true;
			aposLeitura(await chamar('LerTextoColado', jsonAscii({ texto })));
			break;
		}
		case 'confirmar-importacao': confirmarImportacao(); break;
		case 'cancelar-importacao': E.resumo = null; E.colando = false; chamar('CancelarImportacao'); desenhar(); break;
		case 'sair':
			if (!E.confirmarSair) { E.confirmarSair = true; desenhar(); return; }
			chamar('Sair');
			break;
	}
});

carregar();
