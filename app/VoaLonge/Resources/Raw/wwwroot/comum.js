'use strict';

// Funções comuns às telas (inicio.js e viagem.js): ponte com o C#, texto, datas, dinheiro, mensagens e a folha de edição.

// ---------- Ponte com o C# ----------

// No Android, a ponte do MAUI manda os parâmetros num cabeçalho HTTP (X-Maui-Request-Body), que só aceita Latin-1.
// Todo JSON com texto livre vai com os caracteres fora do ASCII escritos como \uXXXX; o C# lê com JsonNode.Parse.
const jsonAscii = valor => JSON.stringify(valor).replace(/[\u0080-\uffff]/g,
	c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

async function chamar(metodo, ...args) {
	const r = await window.HybridWebView.InvokeDotNet(metodo, args);
	if (typeof r === 'string') {
		try { return JSON.parse(r); } catch { return r; }
	}
	return r;
}

// Links: abrem fora do app (navegador, Google Maps…), pelo C#.
document.addEventListener('click', ev => {
	const a = ev.target.closest && ev.target.closest('a[href^="http"]');
	if (!a) return;
	ev.preventDefault();
	chamar('AbrirLink', jsonAscii({ url: a.href }));
});

// ---------- Texto ----------

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
	({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const linkify = s => s.replace(/(https?:\/\/[^\s<]+[^\s<.,;:)\]])/g, '<a href="$1">$1</a>');

// Texto de várias linhas: cada linha vira um parágrafo. Linhas com ⚠ ganham destaque, e alguns começos viram etiqueta.
const ETIQUETAS = [
	[/^VERIFICAR DISPONIBILIDADE:?\s*/, 'Verificar disponibilidade'],
	[/^PENDENTE:?\s*/, 'Pendente'],
	[/^ESTAÇÃO:\s*/, 'Estação'],
	[/^ANTES DE EMBARCAR:\s*/, 'Antes de embarcar'],
	[/^RESERVAR:\s*/, 'Reservar'],
];
function linhas(texto) {
	const ls = String(texto || '').split('\n').map(l => l.trim()).filter(Boolean);
	if (!ls.length) return '';
	return `<div class="lines">${ls.map(l => {
		let h = linkify(esc(l));
		if (/^⚠/.test(l)) return `<p class="ln warn"><span class="w">⚠</span>${h.replace(/^⚠\s*/, ' ')}</p>`;
		for (const [re, rotulo] of ETIQUETAS) h = h.replace(re, `<span class="tag">${rotulo}</span>`);
		h = h.replace(/^(★+)\s*/, (m, st) => `<span class="stars" title="${st.length} estrela${st.length > 1 ? 's' : ''} Michelin">${st}</span>`);
		return `<p class="ln">${h}</p>`;
	}).join('')}</div>`;
}

// Markdown curto das respostas do Claude: parágrafos, listas, títulos, negrito, itálico e links.
function mdCurto(texto) {
	const inline = t => {
		const links = [];
		let h = esc(t).replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, txt, url) => { links.push(`<a href="${url}">${txt}</a>`); return `\u0000${links.length - 1}\u0000`; });
		h = linkify(h)
			.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
			.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, '$1<em>$2</em>');
		return h.replace(/\u0000(\d+)\u0000/g, (m, i) => links[Number(i)]);
	};
	const html = [];
	let lista = null;
	const fechar = () => { if (lista) { html.push(`<${lista.tipo}>${lista.itens.map(i => `<li>${inline(i)}</li>`).join('')}</${lista.tipo}>`); lista = null; } };
	for (const bruta of String(texto || '').split('\n')) {
		const l = bruta.trim();
		const item = l.match(/^(?:[-•*]|(\d+)[.)])\s+(.*)$/);
		if (item) {
			const tipo = item[1] ? 'ol' : 'ul';
			if (!lista || lista.tipo !== tipo) { fechar(); lista = { tipo, itens: [] }; }
			lista.itens.push(item[2]);
			continue;
		}
		fechar();
		if (!l) continue;
		const titulo = l.match(/^#{1,4}\s+(.*)$/);
		html.push(titulo ? `<p class="md-h">${inline(titulo[1])}</p>` : `<p>${inline(l)}</p>`);
	}
	fechar();
	return `<div class="md">${html.join('')}</div>`;
}

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Id a partir do nome (ex.: "Viagem ao Japão" + 2027 → viagem-ao-japao-2027).
const slug = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
	.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);

// ---------- Datas (texto aaaa-mm-dd, contas em UTC para não depender do fuso do aparelho) ----------

const DS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const DS_LONGO = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const ehData = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const dObj = iso => { const [a, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d)); };
const paraIso = dt => dt.toISOString().slice(0, 10);
const somarDias = (iso, n) => { const d = dObj(iso); d.setUTCDate(d.getUTCDate() + n); return paraIso(d); };
const diasEntre = (a, b) => Math.round((dObj(b) - dObj(a)) / 86400000);
const dm = iso => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '';
const dma = iso => iso ? `${dm(iso)}/${iso.slice(0, 4)}` : '';
const ds = iso => DS[dObj(iso).getUTCDay()];
const mesCurto = iso => MES_CURTO[Number(iso.slice(5, 7)) - 1];
const dataLonga = iso => { const d = dObj(iso); return `${DS_LONGO[d.getUTCDay()]}, ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]} de ${d.getUTCFullYear()}`; };
const intervalo = (a, b) => a === b ? dm(a) : a.slice(5, 7) === b.slice(5, 7) ? `${a.slice(8, 10)}–${dm(b)}` : `${dm(a)}–${dm(b)}`;
function hojeEm(fuso) {
	try {
		return new Intl.DateTimeFormat('en-CA', { timeZone: fuso || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
	} catch {
		return paraIso(new Date(Date.now() - new Date().getTimezoneOffset() * 60000));
	}
}
const ehHora = s => /^\d{1,2}:\d{2}$/.test(String(s || '').trim());
const hm = s => ehHora(s) ? s.trim().replace(':', 'h') : s;
const agoraIso = () => {
	const d = new Date(), o = -d.getTimezoneOffset(), sinal = o >= 0 ? '+' : '-', p = n => String(Math.floor(Math.abs(n))).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sinal}${p(o / 60)}:${p(o % 60)}`;
};

// Em que fase a viagem está, pelo dia de hoje na origem (antes) e no destino (durante).
function faseDaViagem(v) {
	if (!v || !ehData(v.inicio) || !ehData(v.fim)) return { fase: '?' };
	const origem = hojeEm(v.fusoOrigem), destino = hojeEm(v.fusoDestino || v.fusoOrigem);
	if (origem < v.inicio) return { fase: 'antes', faltam: diasEntre(origem, v.inicio) };
	if (origem > v.fim && destino > v.fim) return { fase: 'depois' };
	return { fase: 'durante', hoje: destino < v.inicio ? v.inicio : destino };
}

// ---------- Dinheiro ----------

// Moedas de valor baixo: a cotação aparece por 1.000 unidades (¥ 1.000 = R$ 31,80).
const MOEDAS_POR_MIL = new Set(['JPY', 'KRW', 'CLP', 'COP', 'IDR', 'VND', 'HUF', 'PYG', 'ARS', 'ISK', 'UGX', 'TZS', 'KHR', 'LAK', 'IRR', 'MNT']);
const MOEDAS_COMUNS = ['BRL', 'JPY', 'USD', 'EUR', 'GBP', 'ARS', 'CLP', 'UYU', 'PYG', 'MXN', 'CAD', 'AUD', 'CHF', 'KRW', 'CNY', 'THB', 'COP', 'PEN', 'ZAR', 'NZD'];
function todasAsMoedas() {
	try {
		const lista = Intl.supportedValuesOf('currency');
		return [...MOEDAS_COMUNS, ...lista.filter(m => !MOEDAS_COMUNS.includes(m))];
	} catch {
		return MOEDAS_COMUNS;
	}
}
function dinheiro(valor, moeda) {
	const n = Number(valor) || 0;
	try {
		return n.toLocaleString('pt-BR', { style: 'currency', currency: moeda || 'BRL', currencyDisplay: 'narrowSymbol' });
	} catch {
		return `${moeda} ${n.toLocaleString('pt-BR')}`;
	}
}
function simboloMoeda(moeda) {
	try {
		return (0).toLocaleString('pt-BR', { style: 'currency', currency: moeda, currencyDisplay: 'narrowSymbol' }).replace(/[\d\s,.\u00a0]/g, '') || moeda;
	} catch {
		return moeda;
	}
}
// "1.350,00", "1350.5", "R$ 45,90", "¥1.200" → número.
function lerNumero(bruto) {
	let s = String(bruto ?? '').trim().replace(/[^\d,.-]/g, '');
	if (!s) return NaN;
	if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
	else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
	return Number(s);
}
const numeroParaCampo = n => (n === null || n === undefined || n === '') ? '' : String(n).replace('.', ',');

// ---------- Fusos ----------

const FUSOS_COMUNS = ['America/Sao_Paulo', 'Asia/Tokyo', 'Europe/London', 'Europe/Paris', 'Europe/Lisbon', 'Europe/Madrid',
	'Europe/Rome', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'America/Argentina/Buenos_Aires',
	'America/Santiago', 'America/Montevideo', 'America/Mexico_City', 'America/Bogota', 'America/Lima', 'Asia/Seoul',
	'Asia/Shanghai', 'Asia/Bangkok', 'Asia/Singapore', 'Asia/Dubai', 'Australia/Sydney', 'Pacific/Auckland'];
function todosOsFusos() {
	try {
		const lista = Intl.supportedValuesOf('timeZone');
		return [...FUSOS_COMUNS, ...lista.filter(f => !FUSOS_COMUNS.includes(f))];
	} catch {
		return FUSOS_COMUNS;
	}
}

// ---------- Mensagem rápida ----------

function aviso(msg) {
	let t = document.getElementById('toast');
	if (!t) {
		t = document.createElement('div');
		t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite');
		document.body.appendChild(t);
	}
	t.textContent = msg; t.hidden = false;
	clearTimeout(aviso._t); aviso._t = setTimeout(() => { t.hidden = true; }, 3400);
}

// Mensagem depois de gravar: { ok, naFila, erro }.
function avisoGravacao(r, msgOk) {
	if (!r || !r.ok) { aviso(`Não deu para salvar: ${(r && r.erro) || 'erro desconhecido'}.`); return false; }
	aviso(r.naFila ? `${msgOk} Sem internet: vai para a nuvem quando a conexão voltar.` : msgOk);
	return true;
}

// ---------- Folha de edição (formulário que sobe por cima da tela) ----------
//
// abrirFolha({ titulo, campos, valores, foco, aoSalvar(valores) → Promise<bool>, aoApagar() → Promise<bool>, rotuloApagar })
// Tipos de campo: texto, area, data, numero, inteiro, dinheiro, sim (caixa), opcoes (select), lista (separada por vírgula), cor.

const folha = { aberta: null };

function campoHtml(c, v) {
	const id = `f-${c.chave}`;
	const dica = c.dica ? `<span class="form-hint">${esc(c.dica)}</span>` : '';
	const req = c.obrigatorio ? ' required' : '';
	const ph = c.exemplo ? ` placeholder="${esc(c.exemplo)}"` : '';
	switch (c.tipo) {
		case 'area':
			return `<label class="c6">${esc(c.rotulo)}<textarea id="${id}" data-chave="${c.chave}" rows="${Math.min(14, Math.max(3, String(v || '').split('\n').length + 1))}"${ph}>${esc(v ?? '')}</textarea>${dica}</label>`;
		case 'sim':
			return `<label class="c6 check"><input type="checkbox" id="${id}" data-chave="${c.chave}" ${v ? 'checked' : ''}> ${esc(c.rotulo)}${dica}</label>`;
		case 'opcoes': {
			const ops = (typeof c.opcoes === 'function' ? c.opcoes() : c.opcoes).map(o => Array.isArray(o) ? o : [o, o]);
			return `<label class="${c.largura || 'c3'}">${esc(c.rotulo)}<select id="${id}" data-chave="${c.chave}">${ops.map(([valor, rotulo]) =>
				`<option value="${esc(valor)}" ${String(valor) === String(v ?? '') ? 'selected' : ''}>${esc(rotulo)}</option>`).join('')}</select>${dica}</label>`;
		}
		case 'data':
			return `<label class="${c.largura || 'c3'}">${esc(c.rotulo)}<input type="date" id="${id}" data-chave="${c.chave}" value="${esc(v ?? '')}"${req}${c.somenteLeitura ? ' readonly' : ''}>${dica}</label>`;
		case 'cor':
			return `<label class="${c.largura || 'c3'}">${esc(c.rotulo)}<input type="color" id="${id}" data-chave="${c.chave}" value="${esc(v || '#8A90A2')}">${dica}</label>`;
		case 'numero': case 'inteiro': case 'dinheiro':
			return `<label class="${c.largura || 'c3'}">${esc(c.rotulo)}<input type="text" inputmode="decimal" id="${id}" data-chave="${c.chave}" value="${esc(c.tipo === 'inteiro' ? (v ?? '') : numeroParaCampo(v))}"${ph}${req}>${dica}</label>`;
		case 'lista':
			return `<label class="${c.largura || 'c6'}">${esc(c.rotulo)}<input type="text" id="${id}" data-chave="${c.chave}" value="${esc((v || []).join(', '))}"${ph}>${dica}</label>`;
		default:
			return `<label class="${c.largura || 'c6'}">${esc(c.rotulo)}<input type="text" id="${id}" data-chave="${c.chave}" value="${esc(v ?? '')}"${ph}${req}>${dica}</label>`;
	}
}

function abrirFolha(opcoes) {
	fecharFolha();
	const { titulo, campos, valores = {}, foco, rotuloApagar, intro, rotuloSalvar } = opcoes;
	const el = document.createElement('div');
	el.className = 'sheet-bg';
	el.innerHTML = `<form class="sheet" role="dialog" aria-modal="true" aria-label="${esc(titulo)}" autocomplete="off" novalidate>
		<header><h2>${esc(titulo)}</h2><button type="button" class="btn ghost small" data-folha="fechar">Fechar</button></header>
		${intro ? `<div class="sheet-intro">${intro}</div>` : ''}
		<div class="form">${campos.map(c => campoHtml(c, valores[c.chave])).join('')}</div>
		<footer>${opcoes.aoApagar ? `<button type="button" class="btn danger" data-folha="apagar">${esc(rotuloApagar || 'Apagar')}</button>` : '<span></span>'}
			<span class="sp"></span><button type="button" class="btn ghost" data-folha="fechar">Cancelar</button><button type="submit" class="btn primary">${esc(rotuloSalvar || 'Salvar')}</button></footer>
	</form>`;
	document.body.appendChild(el);
	document.body.classList.add('com-folha');
	folha.aberta = { el, opcoes, confirmarApagar: false };
	const alvo = foco ? el.querySelector(`[data-chave="${foco}"]`) : el.querySelector('input:not([readonly]), textarea, select');
	if (alvo) setTimeout(() => {
		alvo.focus();
		alvo.scrollIntoView({ block: 'center' });
		try { const n = alvo.value.length; alvo.setSelectionRange(n, n); } catch { /* campos sem seleção */ }
	}, 30);

	el.addEventListener('click', async ev => {
		if (ev.target === el) { fecharFolha(); return; }
		const b = ev.target.closest('[data-folha]');
		if (!b) return;
		if (b.dataset.folha === 'fechar') fecharFolha();
		if (b.dataset.folha === 'apagar') {
			if (!folha.aberta.confirmarApagar) { folha.aberta.confirmarApagar = true; b.textContent = 'Confirmar: apagar'; return; }
			b.disabled = true;
			if (await opcoes.aoApagar()) fecharFolha(); else b.disabled = false;
		}
	});
	el.querySelector('form').addEventListener('submit', async ev => {
		ev.preventDefault();
		const lidos = lerFolha(campos, el);
		if (lidos.erro) { aviso(lidos.erro); return; }
		const botao = el.querySelector('button[type="submit"]');
		botao.disabled = true;
		if (await opcoes.aoSalvar(lidos.valores)) fecharFolha(); else botao.disabled = false;
	});
	el.addEventListener('input', ev => {
		if (ev.target.tagName === 'TEXTAREA') ev.target.rows = Math.min(14, Math.max(3, ev.target.value.split('\n').length + 1));
	});
}

function lerFolha(campos, el) {
	const valores = {};
	for (const c of campos) {
		const input = el.querySelector(`[data-chave="${c.chave}"]`);
		if (!input || c.somenteLeitura) continue;
		let v = input.value;
		switch (c.tipo) {
			case 'sim': v = input.checked; break;
			case 'numero': case 'dinheiro':
				v = String(v).trim() === '' ? null : lerNumero(v);
				if (v !== null && (!isFinite(v) || v < 0)) return { erro: `${c.rotulo}: digite um número, por exemplo 1.350,00.` };
				break;
			case 'inteiro':
				v = String(v).trim() === '' ? null : Number(String(v).replace(/\D/g, ''));
				break;
			case 'lista': v = String(v).split(/[,;\n]/).map(x => x.trim()).filter(Boolean); break;
			case 'data': v = v || null; break;
			default: v = String(v).replace(/\r/g, '').trim();
		}
		if (c.obrigatorio && (v === null || v === '' || (Array.isArray(v) && !v.length))) return { erro: `Preencha: ${c.rotulo}.` };
		valores[c.chave] = v;
	}
	return { valores };
}

function fecharFolha() {
	if (!folha.aberta) return;
	folha.aberta.el.remove();
	folha.aberta = null;
	document.body.classList.remove('com-folha');
}

document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && folha.aberta) fecharFolha(); });

// Botão voltar do Android (PainelPagina.OnBackButtonPressed): fecha a folha aberta antes de sair da tela.
window.voltar = () => {
	if (!folha.aberta) return false;
	fecharFolha();
	return true;
};
