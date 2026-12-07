'use strict';

// Uma viagem aberta: Roteiro, Hospedagem, Transporte, Gastos, Pendências e Ajustes.
// Os dados vêm do C# (Ponte.LerViagem) e cada mudança é gravada na hora (Atualizar, Criar, Apagar). Sem internet,
// a gravação fica no aparelho e vai para a nuvem depois (cache do Firestore).
// O visual e boa parte da lógica vieram da página "Viagem ao Japão 2027" feita no Claude, agora para qualquer destino.

/* ================= Constantes ================= */
const PEND_CATS = ['Reservar ou comprar', 'Confirmar', 'Decidir', 'Preparar', 'Outros'];
const GASTO_CATS = ['Alimentação', 'Transporte', 'Ingressos', 'Compras', 'Hospedagem', 'Outros'];
const VIEWS = ['roteiro', 'hospedagem', 'transporte', 'gastos', 'pendencias', 'ajustes'];
const MODOS = [['voo', '✈️ Voo'], ['trem', '🚅 Trem'], ['onibus', '🚌 Ônibus'], ['carro', '🚗 Carro'], ['barco', '⛴️ Barco'], ['outro', '📍 Outro']];
const ICONE_MODO = { voo: '✈️', trem: '🚅', onibus: '🚌', carro: '🚗', barco: '⛴️', outro: '📍' };
const PALETA = ['#2a78d6', '#1baf7a', '#6250d6', '#e87ba4', '#eda100', '#0e9aa7', '#d64545', '#a0652a', '#5a8f29', '#c25fbf'];
const AVIAO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z"/></svg>';

/* ================= Estado ================= */
const S = {
	view: 'roteiro', selDay: null,
	viagem: null, dias: [], hospedagens: [], transportes: [], pendencias: [], gastos: [],
	carregado: false, erro: null, doCache: false,
	expanded: new Set(), confirmDel: null, pendFilter: 'abertas', confirmApagarViagem: 0,
	gForm: { valor: '', moeda: null, categoria: 'Alimentação', dia: '', descricao: '', pagamento: '' },
	pForm: { texto: '', data: '', categoria: 'Reservar ou comprar' },
	cidadesEmOrdem: [],
	perguntas: [],
};
try { const v = localStorage.getItem('viagens.aba'); if (VIEWS.includes(v)) S.view = v; } catch { /* sem armazenamento */ }

/* ================= Utilidades da viagem ================= */
const casa = () => (S.viagem && S.viagem.moedaCasa) || 'BRL';
const local = () => (S.viagem && S.viagem.moedaLocal) || casa();
const umaMoeda = () => local() === casa();
const cotacao = () => umaMoeda() ? 1 : Number(S.viagem && S.viagem.cotacao) || 0;
const porMil = () => MOEDAS_POR_MIL.has(local());
const emCasa = g => g.moeda === casa() ? Number(g.valor) || 0 : (Number(g.valor) || 0) * cotacao();
const emLocal = g => g.moeda === local() ? Number(g.valor) || 0 : (cotacao() ? (Number(g.valor) || 0) / cotacao() : 0);
const brl = n => dinheiro(n, casa());
const loc = n => dinheiro(n, local());
const caminho = (col, id) => id ? `viagens/${S.viagem.id}/${col}/${id}` : `viagens/${S.viagem.id}`;
const pagamentos = () => (S.viagem.formasPagamento && S.viagem.formasPagamento.length) ? S.viagem.formasPagamento : ['Dinheiro', 'Cartão'];

// Nome curto de um lugar: "Aeroporto de Tóquio (Haneda)" → "Haneda".
function curto(nome) {
	const s = String(nome || '');
	const m = s.match(/\(([^()]+)\)\s*$/);
	return m ? m[1] : s.replace(/^Aeroporto (de |do |da |Internacional de )?/i, '');
}

function shortTitle(d) {
	if (d.virtual) return d.titulo;
	const r = String(d.roteiro || '').split('\n')[0];
	const t = r.split(/[(]/)[0].split(/\.\s|\.$/)[0].trim();
	return t || d.local || (d.cidades || []).join(' / ') || 'Dia livre';
}
function stationLine(h) {
	const l = String(h.anotacoes || '').split('\n').find(x => /^ESTAÇÃO:/.test(x.trim()));
	return l ? l.replace(/^\s*ESTAÇÃO:\s*/, '').trim() : '';
}

/* ================= Cidades ================= */
function calcularCidades() {
	const nomes = [];
	const add = n => { if (n && !nomes.includes(n)) nomes.push(n); };
	hospedagensOrdenadas().forEach(h => add(h.cidade));
	diasOrdenados().forEach(d => (d.cidades || []).forEach(add));
	(S.viagem.destinos || []).forEach(add);
	Object.keys(S.viagem.cidades || {}).forEach(add);
	S.cidadesEmOrdem = nomes;
}
function cidade(nome) {
	const meta = (S.viagem.cidades || {})[nome] || {};
	const i = S.cidadesEmOrdem.indexOf(nome);
	const temLocal = !!meta.nomeLocal && meta.nomeLocal !== nome;
	return {
		nome: nome || '—', local: meta.nomeLocal || nome || '—', leitura: meta.leitura || '', temLocal,
		romaji: meta.romaji || (temLocal ? String(nome).toUpperCase() : ''),
		cor: meta.cor || (i >= 0 ? PALETA[i % PALETA.length] : 'var(--c-neutral)'),
		sigla: temLocal ? meta.nomeLocal : String(nome || '?').slice(0, 3).toUpperCase(),
	};
}

/* ================= Derivados ================= */
const diasOrdenados = () => S.dias.slice().sort((a, b) => a.data < b.data ? -1 : 1);
const hospedagensOrdenadas = () => S.hospedagens.slice().sort((a, b) => (a.checkin || '9999').localeCompare(b.checkin || '9999')
	|| (b.bateVolta ? 1 : 0) - (a.bateVolta ? 1 : 0) || (a.ordem || 0) - (b.ordem || 0));
const transportesOrdenados = () => S.transportes.slice().sort((a, b) => (a.dataPartida || '9999').localeCompare(b.dataPartida || '9999')
	|| (ehHora(a.horaPartida) && ehHora(b.horaPartida) ? a.horaPartida.padStart(5, '0').localeCompare(b.horaPartida.padStart(5, '0')) : 0)
	|| (a.ordem || 0) - (b.ordem || 0));

function hotelFor(date) {
	return S.hospedagens.find(h => !h.bateVolta && h.checkin && Number(h.noites) > 0 && h.checkin <= date && date < somarDias(h.checkin, Number(h.noites)));
}
// Trechos do dia: os que saem ou chegam nele, e o voo da madrugada seguinte (antes das 6h) aparece na véspera.
function legsFor(date) {
	return transportesOrdenados().filter(t => t.dataPartida === date || t.dataChegada === date ||
		(t.modo === 'voo' && t.dataPartida === somarDias(date, 1) && ehHora(t.horaPartida) && t.horaPartida.padStart(5, '0') < '06:00'));
}
// Os dias do roteiro, mais o dia do embarque quando o voo sai antes do primeiro dia.
function allDays() {
	const real = diasOrdenados();
	const have = new Set(real.map(d => d.data));
	const first = real.length ? real[0].data : null;
	const virt = transportesOrdenados().filter(t => t.modo === 'voo' && first && t.dataPartida && t.dataPartida < first && !have.has(t.dataPartida))
		.filter((t, i, arr) => arr.findIndex(x => x.dataPartida === t.dataPartida) === i)
		.map(t => ({ id: 'v-' + t.id, data: t.dataPartida, virtual: true, titulo: 'Embarque', cidades: [], local: `${t.de} → ${t.para}` }));
	return virt.concat(real).sort((a, b) => a.data < b.data ? -1 : 1);
}
const numeroDoDia = d => diasOrdenados().findIndex(x => x.data === d.data) + 1;
function segments() {
	return hospedagensOrdenadas().filter(h => ehData(h.checkin)).map(h => {
		const out = h.bateVolta ? h.checkin : somarDias(h.checkin, Number(h.noites) || 0);
		return { id: h.id, cidade: h.cidade, checkin: h.checkin, checkout: out, noites: Number(h.noites) || 0, bateVolta: !!h.bateVolta };
	});
}
function segOfDay(day) {
	if (!day || day.virtual) return null;
	const segs = segments();
	const bate = segs.find(s => s.bateVolta && s.checkin === day.data && (day.cidades || []).includes(s.cidade));
	if (bate) return bate;
	const h = hotelFor(day.data);
	if (h) return segs.find(s => s.id === h.id) || null;
	return segs.slice().reverse().find(s => !s.bateVolta && s.checkin <= day.data) || null;
}
const sortedPend = () => S.pendencias.slice().sort((a, b) => {
	const da = a.data || '9999', db = b.data || '9999';
	return da !== db ? (da < db ? -1 : 1) : (a.ordem || 0) - (b.ordem || 0);
});
// "7º em Tokyo, 1º em Hakone": conta os dias seguidos em cada cidade até este.
function diaNaCidade(d, nome) {
	const dias = diasOrdenados();
	let i = dias.findIndex(x => x.data === d.data), n = 0;
	while (i >= 0 && (dias[i].cidades || []).includes(nome) && (n === 0 || diasEntre(dias[i].data, dias[i + 1].data) === 1)) { n++; i--; }
	return n;
}
function localDayLabel(d) {
	const cs = (d.cidades || []).filter(c => !segments().some(s => s.bateVolta && s.cidade === c && s.checkin === d.data));
	if (!cs.length) return '';
	if (cs.length === 1) return `${diaNaCidade(d, cs[0])}º em ${cs[0]}`;
	return `${diaNaCidade(d, cs[0])}º em ${cs[0]}, 1º em ${cs[cs.length - 1]}`;
}

/* ================= Desenho ================= */
let raf = 0;
const agendar = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; desenhar(); }); };
const main = document.getElementById('main');

function desenhar() {
	if (S.viagem) calcularCidades();
	desenharTopo();
	const keep = {};
	main.querySelectorAll('[data-keep-scroll]').forEach(el => { keep[el.id] = [el.scrollLeft, el.scrollTop]; });
	main.innerHTML = viewHtml();
	Object.entries(keep).forEach(([id, [l, t]]) => { const el = document.getElementById(id); if (el) { el.scrollLeft = l; el.scrollTop = t; } });
}

function desenharTopo() {
	document.querySelectorAll('.tab').forEach(t => t.setAttribute('aria-selected', String(t.dataset.view === S.view)));
	const badge = document.getElementById('pend-badge');
	badge.hidden = !S.carregado; badge.textContent = S.pendencias.filter(p => !p.feito).length;
	const st = document.getElementById('status');
	const v = S.viagem;
	if (!v) { st.innerHTML = `<span>${S.erro ? 'Sem dados' : 'Carregando…'}</span>`; return; }
	document.getElementById('nome').textContent = v.nome || 'Viagem';
	const marca = document.getElementById('marca');
	marca.textContent = v.marca || (v.nome || '?').trim().charAt(0).toUpperCase();
	const cores = S.cidadesEmOrdem.slice(0, 6).map(n => cidade(n).cor);
	marca.style.setProperty('--faixa', cores.length > 1 ? `linear-gradient(90deg, ${cores.map((c, k) => `${c} ${(k / cores.length * 100).toFixed(1)}% ${((k + 1) / cores.length * 100).toFixed(1)}%`).join(', ')})` : (cores[0] || 'var(--accent)'));
	const destinos = (v.destinos && v.destinos.length ? v.destinos : S.cidadesEmOrdem).join(' · ');
	document.getElementById('sub').textContent = `${ehData(v.inicio) ? `${dma(v.inicio)} a ${dma(v.fim)}` : ''}${destinos ? ` · ${destinos}` : ''}`;
	const t = faseDaViagem(v);
	st.classList.toggle('live', t.fase === 'durante');
	if (t.fase === 'antes') st.innerHTML = `<b>${t.faltam}</b><span>${t.faltam === 1 ? 'dia' : 'dias'} para o embarque · ${dm(v.inicio)}</span>`;
	else if (t.fase === 'durante') {
		const d = S.dias.find(x => x.data === t.hoje);
		st.innerHTML = d ? `<b>Dia ${numeroDoDia(d)}</b><span>de ${S.dias.length} · ${esc(d.local || (d.cidades || []).join('/'))}</span>` : `<b>Em trânsito</b><span>${dm(t.hoje)}</span>`;
	} else if (t.fase === 'depois') st.innerHTML = '<span>Viagem concluída</span>';
	else st.innerHTML = '';
}

function viewHtml() {
	if (!S.carregado) return '<div class="notice"><h2>Carregando a viagem</h2><p>Roteiro, hotéis, trens, gastos e pendências aparecem aqui em instantes.</p></div>';
	if (!S.viagem) return `<div class="notice"><h2>Não deu para abrir a viagem</h2><p>${esc(S.erro || '')}</p><button class="btn" data-acao="recarregar">Tentar de novo</button></div>`;
	const off = S.doCache ? '<p class="offline">Sem conexão: mostrando o que está guardado no aparelho. O que você mudar vai para a nuvem quando a internet voltar.</p>' : '';
	const views = { hospedagem: viewHospedagem, transporte: viewTransporte, gastos: viewGastos, pendencias: viewPendencias, ajustes: viewAjustes };
	return off + (views[S.view] || viewRoteiro)();
}

const editBtn = (attrs, label, txt = 'Editar') => `<button class="edit-btn" ${attrs} aria-label="${esc(label)}">${txt}</button>`;

function block(title, d, field, empty) {
	return `<section class="blk"><header><h3>${title}</h3>${editBtn(`data-editar-dia="${d.data}" data-foco="${field}"`, 'Editar ' + title.toLowerCase())}</header>${linhas(d[field]) || `<p class="empty-field">${empty}</p>`}</section>`;
}

/* ---------- ROTEIRO ---------- */
function viewRoteiro() {
	const days = allDays();
	if (!days.length) return `<div class="notice"><h2>O roteiro ainda está vazio</h2><p>Adicione os dias da viagem um a um, ou importe o arquivo da viagem na tela inicial.</p><button class="btn primary" data-acao="novo-dia">Adicionar dia</button></div>`;
	if (!S.selDay || !days.find(d => d.data === S.selDay)) {
		const t = faseDaViagem(S.viagem);
		const today = t.fase === 'durante' && days.find(d => d.data === t.hoje);
		S.selDay = today ? today.data : (diasOrdenados()[0] || days[0]).data;
	}
	const day = days.find(d => d.data === S.selDay);
	return routeHtml(day) + `<div class="rot">${dayListHtml(days)}<article aria-live="polite">${dayDetailHtml(day, days)}</article></div>`;
}

function routeHtml(day) {
	const segs = segments();
	if (!segs.length) return '';
	const on = segOfDay(day);
	const ts = transportesOrdenados();
	const ida = ts.find(t => t.modo === 'voo' && t.dataChegada && t.dataChegada <= segs[0].checkin);
	const volta = ts.slice().reverse().find(t => t.modo === 'voo' && t.dataPartida && t.dataPartida >= segs[segs.length - 1].checkout);
	return `<div class="route-scroll" id="route-scroll" data-keep-scroll><div class="route" role="list" aria-label="Linha da viagem">
		<div class="route-end">${AVIAO}${esc(ida ? curto(ida.para) : 'Ida')}<small>${ida ? `${dm(ida.dataChegada)} ${esc(hm(ida.horaChegada) || '')}` : ''}</small></div>
		<div class="route-track">${segs.map(s => {
			const c = cidade(s.cidade);
			const w = s.bateVolta ? 0.9 : Math.max(1, s.noites);
			const dates = s.bateVolta ? dm(s.checkin) : intervalo(s.checkin, s.checkout);
			return `<button role="listitem" class="seg${s.bateVolta ? ' day-trip' : ''}${on && on.id === s.id ? ' on' : ''}" style="flex-grow:${w};--c:${c.cor}" data-day="${s.checkin}" aria-label="${esc(s.cidade)}, ${esc(dates)}${s.bateVolta ? ', bate-volta' : ''}">
				<span class="seg-bar"></span><span class="seg-kanji" lang="${c.temLocal ? 'ja' : 'pt-BR'}">${esc(c.temLocal ? c.local : c.nome)}</span>${c.temLocal ? `<span class="seg-name">${esc(s.cidade)}</span>` : ''}<span class="seg-dates">${esc(dates)}</span></button>`;
		}).join('')}</div>
		<div class="route-end">${AVIAO}${esc(volta ? 'Volta' : 'Fim')}<small>${volta ? `${dm(volta.dataPartida)} ${esc(hm(volta.horaPartida) || '')}` : dm(S.viagem.fim)}</small></div>
	</div></div>`;
}

function dayListHtml(days) {
	const t = faseDaViagem(S.viagem);
	const groups = [];
	days.forEach(d => {
		const key = d.virtual ? '_ida' : (d.cidades || []).slice(-1)[0] || d.local || '—';
		const g = groups[groups.length - 1];
		if (g && g.key === key) g.days.push(d); else groups.push({ key, days: [d] });
	});
	const pendBy = {};
	S.pendencias.forEach(p => { if (!p.feito && p.data) pendBy[p.data] = (pendBy[p.data] || 0) + 1; });
	return `<nav class="daylist" aria-label="Dias da viagem" id="daylist" data-keep-scroll><div class="daylist-inner" id="daylist-inner" data-keep-scroll>${groups.map(g => {
		const c = g.key === '_ida' ? { local: 'Ida', cor: 'var(--c-neutral)', temLocal: false } : cidade(g.key);
		const a = g.days[0].data, b = g.days[g.days.length - 1].data;
		return `<div class="dgroup" style="--c:${c.cor}"><div class="dgroup-h"><i></i><b lang="${c.temLocal ? 'ja' : 'pt-BR'}">${esc(c.local)}</b>${c.temLocal ? ` ${esc(g.key)}` : ''} · <span class="mono">${intervalo(a, b)}</span></div>${g.days.map(d => {
			const isToday = t.fase === 'durante' && t.hoje === d.data;
			const moving = (d.cidades || []).length > 1;
			const pc = pendBy[d.data] || 0;
			const cc = d.virtual ? 'var(--c-neutral)' : cidade((d.cidades || []).slice(-1)[0]).cor;
			return `<button class="dbtn" style="--c:${cc}" data-day="${d.data}" aria-current="${d.data === S.selDay}">
				<span class="dnum">${d.data.slice(8, 10)}<small>${ds(d.data)} ${mesCurto(d.data)}</small></span>
				<span class="dtitle">${esc(shortTitle(d))}</span>
				<span class="dmeta">${isToday ? '<span class="pip today">hoje</span>' : ''}${moving ? '<span class="pip move" title="Troca de cidade">mala</span>' : ''}${pc ? `<span class="pip" title="${pc} pendência(s) abertas">${pc}</span>` : ''}</span>
			</button>`;
		}).join('')}</div>`;
	}).join('')}<button class="add-btn" data-acao="novo-dia">+ Dia</button></div></nav>`;
}

function dayDetailHtml(d, days) {
	const i = days.findIndex(x => x.data === d.data);
	const prev = days[i - 1], next = days[i + 1];
	const navLbl = x => {
		if (!x) return '';
		const onde = x.virtual ? x.titulo : (x.local || (x.cidades || []).join('/'));
		return `${dm(x.data)}${onde ? ` · ${esc(onde)}` : ''}`;
	};
	let kanji, kana = '', romaji, band, latino = false;
	if (d.virtual) {
		const voo = legsFor(d.data)[0];
		kanji = 'Embarque'; romaji = voo ? `${String(curto(voo.de)).toUpperCase()}  →  ${String(curto(voo.para)).toUpperCase()}` : ''; band = 'var(--c-neutral)'; latino = true;
	} else {
		const nomes = d.cidades && d.cidades.length ? d.cidades : [d.local || 'Dia livre'];
		const cs = nomes.map(cidade);
		latino = cs.every(c => !c.temLocal);
		kanji = cs.map(c => `<span lang="${c.temLocal ? 'ja' : 'pt-BR'}">${esc(c.local)}</span>`).join('<span class="arrow" aria-hidden="true">→</span>');
		kana = cs.length === 1 ? cs[0].leitura : '';
		romaji = cs.map(c => c.romaji).filter(Boolean).join('  →  ');
		band = cs.length === 1 ? cs[0].cor : `linear-gradient(90deg, ${cs.map((c, k) => `${c.cor} ${(k / cs.length * 100).toFixed(1)}% ${((k + 1) / cs.length * 100).toFixed(1)}%`).join(', ')})`;
	}
	const ldl = d.virtual ? '' : localDayLabel(d);
	const mid = d.virtual ? 'Antes do dia 1' : `Dia ${numeroDoDia(d)} de ${S.dias.length}${ldl ? ` · ${esc(ldl)}` : ''}`;

	const sign = `<div class="sign" style="--band:${band}">
		<div class="sign-top">${kana ? `<span class="sign-kana" lang="ja">${esc(kana)}</span>` : ''}<h2 class="sign-kanji${latino ? ' latin' : ''}">${kanji}</h2>${romaji ? `<span class="sign-romaji">${esc(romaji)}</span>` : ''}</div>
		<div class="sign-band"></div>
		<div class="sign-nav">
			<button class="prev" data-day="${prev ? prev.data : ''}" ${prev ? '' : 'disabled'} aria-label="Dia anterior"><span aria-hidden="true">←</span><span class="lbl">${navLbl(prev)}</span></button>
			<span class="mid">${mid}</span>
			<button class="next" data-day="${next ? next.data : ''}" ${next ? '' : 'disabled'} aria-label="Próximo dia"><span class="lbl">${navLbl(next)}</span><span aria-hidden="true">→</span></button>
		</div></div>`;

	const dateLine = `<p class="day-date"><b>${dataLonga(d.data)}</b>${d.virtual ? ` · ${esc(d.local)}` : ''}${d.virtual ? '' : ` ${editBtn(`data-editar-dia="${d.data}"`, 'Editar o dia', 'Editar dia')}`}</p>`;

	// fatos: pernoite / check-in-out / transporte
	const h = d.virtual ? null : hotelFor(d.data);
	const legs = legsFor(d.data);
	let pern;
	if (h) {
		const st = stationLine(h);
		pern = `<p><b>${esc(h.nome || h.cidade)}</b></p>${st ? `<p class="sub">${esc(st.split(' — ')[0])}${st.includes('—') ? ' — ' + esc(st.split(' — ')[1].split('.')[0]) : ''}</p>` : ''}${editBtn(`data-openhotel="${h.id}" style="margin-left:-6px"`, 'Ver hotel', 'Ver hotel')}`;
	} else if (legs.some(l => l.modo === 'voo')) {
		pern = '<p>No avião</p><p class="sub">Sem hotel nesta noite.</p>';
	} else pern = '<p class="sub">Sem hotel registrado.</p>';

	const cio = d.virtual ? '<p class="sub">—</p>'
		: `${d.checkInOut ? d.checkInOut.split('\n').filter(Boolean).map(l => `<p>${esc(l)}</p>`).join('') : '<p class="sub">Sem troca de hotel.</p>'}${editBtn(`data-editar-dia="${d.data}" data-foco="checkInOut" style="margin-left:-6px"`, 'Editar check-in e check-out')}`;
	const legHtml = legs.length ? legs.map(l => {
		const arrivingOnly = l.dataPartida !== d.data && l.dataChegada === d.data;
		const nextDay = l.dataPartida === somarDias(d.data, 1);
		const tPart = ehHora(l.horaPartida) ? `${hm(l.horaPartida)}${nextDay ? ` (madrugada de ${dm(l.dataPartida)})` : ''}` : esc(l.horaPartida);
		const tCheg = ehHora(l.horaChegada) ? hm(l.horaChegada) : '';
		const ic = esc(l.icone || ICONE_MODO[l.modo] || '');
		const ver = editBtn(`data-openleg="${l.id}" style="margin-left:-6px"`, 'Ver trecho', 'Ver trecho');
		if (!arrivingOnly && !ehHora(l.horaPartida)) return `<div class="leg"><p class="leg-route">${ic} ${esc(l.de)} → ${esc(l.para)}</p><p class="sub">${esc(l.horaPartida || 'Horário a definir')}</p>${ver}</div>`;
		return `<div class="leg"><p class="leg-route">${ic} ${esc(l.de)} → ${esc(l.para)}</p>
			<p class="leg-time">${arrivingOnly ? `Chegada ${dm(l.dataChegada)} ${tCheg}` : `Saída ${tPart}${tCheg ? ` · chegada ${l.dataChegada !== l.dataPartida ? dm(l.dataChegada) + ' ' : ''}${tCheg}` : ''}`}</p>${ver}</div>`;
	}).join('') : '<p class="sub">Sem trecho longo neste dia.</p>';

	const facts = `<div class="facts"><div class="fact"><p class="eyebrow">Pernoite</p>${pern}</div><div class="fact"><p class="eyebrow">Check-in / check-out</p>${cio}</div><div class="fact"><p class="eyebrow">Transporte</p>${legHtml}</div></div>`;

	let blocks = '';
	if (!d.virtual) {
		blocks += block('Roteiro', d, 'roteiro', 'Nada planejado ainda.');
		blocks += block('Alimentação', d, 'alimentacao', 'Sem sugestões ainda.');
		blocks += block('Anotações', d, 'anotacoes', 'Sem anotações.');
	} else {
		const l = legs[0];
		if (l) blocks += `<section class="blk"><header><h3>${l.modo === 'voo' ? 'Voo' : 'Trecho'}</h3></header>${linhas(l.anotacoes) || '<p class="empty-field">Sem anotações.</p>'}</section>`;
	}

	const pend = sortedPend().filter(p => p.data === d.data);
	blocks += `<section class="blk"><header><h3>Pendências deste dia</h3><span>${editBtn(`data-novapend="${d.data}"`, 'Nova pendência neste dia', 'Adicionar')}${editBtn('data-goview="pendencias"', 'Ver todas as pendências', 'Ver todas')}</span></header>${pend.length ? `<ul class="checks">${pend.map(p => pendItem(p, false)).join('')}</ul>` : '<p class="empty-field">Nenhuma pendência ligada a este dia.</p>'}</section>`;

	const gs = S.gastos.filter(g => g.dia === d.data);
	const tot = gs.reduce((s, g) => s + emCasa(g), 0), totL = gs.reduce((s, g) => s + emLocal(g), 0);
	blocks += `<section class="blk"><header><h3>Gastos deste dia</h3><button class="btn small" data-gastodia="${d.data}">Lançar gasto</button></header>${gs.length
		? `<p><b class="mono">${brl(tot)}</b>${umaMoeda() ? '' : ` <span class="mono" style="color:var(--muted)">(${loc(totL)})</span>`} em ${plural(gs.length, 'lançamento', 'lançamentos')}.</p>`
		: '<p class="empty-field">Nada lançado neste dia.</p>'}</section>`;

	return sign + dateLine + facts + blocks;
}

/* ---------- HOSPEDAGEM ---------- */
function viewHospedagem() {
	const hs = hospedagensOrdenadas();
	const totH = hs.reduce((s, h) => s + (Number(h.valor) || 0), 0);
	const noites = hs.reduce((s, h) => s + (h.bateVolta ? 0 : Number(h.noites) || 0), 0);
	const kv = (k, v) => `<div class="kv"><div class="k">${k}</div><div class="v">${v}</div></div>`;
	const cards = hs.map(h => {
		const c = cidade(h.cidade);
		const open = S.expanded.has('h:' + h.id);
		const acoes = `<div class="actions"><button class="btn small" data-editar="hospedagens" data-id="${h.id}">Editar</button><button class="btn small" data-mapa="${h.id}">Abrir no mapa</button></div>`;
		if (h.bateVolta) {
			return `<div class="hotel daytrip" style="--c:${c.cor}"><div class="hotel-main">
				<div class="ktile" lang="ja">${esc(c.sigla)}</div>
				<div><div class="city">${esc(h.cidade)} · ${ehData(h.checkin) ? `${dm(h.checkin)} ${ds(h.checkin)}` : ''}</div><h3>Bate-volta, sem hotel</h3></div>
				<button class="expander" data-expand="h:${h.id}" aria-expanded="${open}">${open ? 'Fechar' : 'Detalhes'}</button></div>
				${open ? `<div class="more">${linhas(h.anotacoes) || '<p class="empty-field">Sem anotações.</p>'}<div class="actions"><button class="btn small" data-editar="hospedagens" data-id="${h.id}">Editar</button></div></div>` : ''}</div>`;
		}
		const out = ehData(h.checkin) ? somarDias(h.checkin, Number(h.noites) || 0) : '';
		const datas = ehData(h.checkin) ? `${dm(h.checkin)} ${ds(h.checkin)} → ${dm(out)} ${ds(out)}` : 'sem data';
		return `<div class="hotel" style="--c:${c.cor}"><div class="hotel-main">
			<div class="ktile" lang="ja">${esc(c.sigla)}</div>
			<div style="min-width:0"><div class="city">${esc(h.cidade)}<span class="sm-only"> · ${ehData(h.checkin) ? `${dm(h.checkin)} → ${dm(out)}` : ''}</span></div><h3>${esc(h.nome || 'Hotel sem nome')}</h3></div>
			<div class="kv hide-sm"><div class="k">Datas</div><div class="v mono">${datas}</div></div>
			<div class="kv val"><div class="k">${plural(Number(h.noites) || 0, 'noite', 'noites')}</div><div class="v mono">${h.valor ? brl(h.valor) : '—'}</div></div>
			<button class="expander" data-expand="h:${h.id}" aria-expanded="${open}">${open ? 'Fechar' : 'Detalhes'}</button></div>
			${open ? `<div class="more"><div class="row2">
				${kv('Check-in → check-out', `<span class="mono">${datas}</span>`)}
				${kv('Reservado em', esc(h.plataforma || '—'))}
				${kv('Código da reserva', h.reserva ? `<span class="mono">${esc(h.reserva)}</span>` : '<span class="empty-field">não informado</span>')}
				${kv('Valor', `<span class="mono">${h.valor ? brl(h.valor) : '—'}</span>`)}
				${h.endereco ? kv('Endereço', esc(h.endereco)) : ''}
			</div>${linhas(h.anotacoes) || '<p class="empty-field">Sem anotações.</p>'}${acoes}</div>` : ''}</div>`;
	}).join('');
	return `<div class="sec-head"><h2 class="h">Hospedagem</h2><span class="total">${plural(noites, 'noite', 'noites')} · <b>${brl(totH)}</b></span></div>
		<div class="toolbar"><button class="add-btn" data-novo="hospedagens">+ Adicionar hospedagem</button></div>
		${hs.length ? `<div class="hotels">${cards}</div>` : '<p class="empty-chart">Nenhuma hospedagem ainda.</p>'}`;
}

/* ---------- TRANSPORTE ---------- */
function viewTransporte() {
	const ts = transportesOrdenados();
	const totT = ts.reduce((s, t) => s + (Number(t.valor) || 0), 0);
	const pendentes = ts.filter(t => /PENDENTE/i.test(t.anotacoes || ''));
	const rows = ts.map(t => {
		const open = S.expanded.has('t:' + t.id);
		const part = ehHora(t.horaPartida) ? `<span class="b-time">${esc(t.horaPartida)}</span>` : `<span class="b-time txt">${esc(t.horaPartida || 'a definir')}</span>`;
		const cheg = ehHora(t.horaChegada) ? `<span class="mono">${esc(t.horaChegada)}</span>${t.dataChegada && t.dataChegada !== t.dataPartida ? ` <small class="b-dim mono">${dm(t.dataChegada)}</small>` : ''}` : `<span class="b-dim" style="font-size:12px;font-style:italic">${esc(t.horaChegada || 'a definir')}</span>`;
		const flag = /PENDENTE/i.test(t.anotacoes || '');
		const kv = (k, v) => `<div class="kv"><div class="k">${k}</div><div class="v">${v}</div></div>`;
		return `<div class="brow"><div class="brow-main" data-expand="t:${t.id}" role="button" tabindex="0" aria-expanded="${open}">
				<div class="b-date">${ehData(t.dataPartida) ? `${dm(t.dataPartida)}<small>${ds(t.dataPartida)}</small>` : '—'}</div>
				${part}
				<div class="b-route"><span class="ic">${esc(t.icone || ICONE_MODO[t.modo] || '')}</span>${esc(t.de)} → ${esc(t.para)}${flag ? '<small class="pending-flag">Pendente</small>' : ''}${t.empresa ? `<small>${esc(t.empresa)}</small>` : ''}</div>
				<div class="b-arr">${cheg}</div>
				<div class="b-code">${t.reserva ? esc(t.reserva) : '<span class="b-dim">—</span>'}</div>
				<div class="b-val">${t.valor ? brl(t.valor) : '<span class="b-dim">—</span>'}</div>
				<div class="b-x">${open ? 'Fechar' : 'Abrir'}</div>
			</div>${open ? `<div class="brow-more"><div class="row2">
				${kv('Saída', `${ehData(t.dataPartida) ? `<span class="mono">${dm(t.dataPartida)}</span> ` : ''}${ehHora(t.horaPartida) ? `<span class="mono">${esc(t.horaPartida)}</span>` : esc(t.horaPartida || '—')}`)}
				${kv('Chegada', `${ehData(t.dataChegada) ? `<span class="mono">${dm(t.dataChegada)}</span> ` : ''}${ehHora(t.horaChegada) ? `<span class="mono">${esc(t.horaChegada)}</span>` : esc(t.horaChegada || '—')}`)}
				${kv('Reserva', t.reserva ? `<span class="mono">${esc(t.reserva)}</span>` : '—')}
				${kv('Valor', t.valor ? `<span class="mono">${brl(t.valor)}</span>` : '—')}
			</div><div><div class="kv" style="margin-bottom:6px"><div class="k">Anotações</div></div>${linhas(t.anotacoes) || '<p class="empty-field">Sem anotações.</p>'}</div>
			<div class="actions"><button class="btn small" data-editar="transportes" data-id="${t.id}">Editar</button></div></div>` : ''}</div>`;
	}).join('');

	return `<div class="sec-head"><h2 class="h">Transporte</h2><span class="total">Valores lançados · <b>${brl(totT)}</b></span></div>
		<div class="toolbar"><button class="add-btn" data-novo="transportes">+ Adicionar trecho</button></div>
		${pendentes.length ? `<p class="ro-note">${plural(pendentes.length, 'trecho tem', 'trechos têm')} pendência anotada. Abra para ver o que falta.</p>` : ''}
		${ts.length ? `<div class="board" role="table" aria-label="Trechos de transporte">
			<div class="board-head" role="row"><span><span class="jp" lang="ja">日付</span>Data</span><span><span class="jp" lang="ja">発車</span>Saída</span><span><span class="jp" lang="ja">行先</span>Trecho</span><span><span class="jp" lang="ja">到着</span>Chegada</span><span><span class="jp" lang="ja">予約</span>Reserva</span><span style="text-align:right"><span class="jp" lang="ja">料金</span>Valor</span><span></span></div>
			${rows}
		</div>` : '<p class="empty-chart">Nenhum trecho ainda.</p>'}`;
}

/* ---------- GASTOS ---------- */
function viewGastos() {
	const hs = S.hospedagens, ts = S.transportes;
	const totH = hs.reduce((s, h) => s + (Number(h.valor) || 0), 0);
	const voos = ts.filter(t => t.modo === 'voo').reduce((s, t) => s + (Number(t.valor) || 0), 0);
	const outros = ts.filter(t => t.modo !== 'voo').reduce((s, t) => s + (Number(t.valor) || 0), 0);
	const plan = totH + voos + outros;
	const gs = S.gastos.slice().sort((a, b) => (a.dia || '') < (b.dia || '') ? -1 : (a.dia || '') > (b.dia || '') ? 1 : (a.criadoEm || '') < (b.criadoEm || '') ? -1 : 1);
	const totB = gs.reduce((s, g) => s + emCasa(g), 0), totL = gs.reduce((s, g) => s + emLocal(g), 0);
	const days = diasOrdenados();
	const f = S.gForm;
	if (!f.moeda || (f.moeda !== local() && f.moeda !== casa())) f.moeda = local();
	if (!f.pagamento || !pagamentos().includes(f.pagamento)) f.pagamento = pagamentos().includes('Cartão') ? 'Cartão' : pagamentos()[0];
	if (!f.dia) { const t = faseDaViagem(S.viagem); f.dia = t.fase === 'durante' && days.find(d => d.data === t.hoje) ? t.hoje : 'antes'; }

	const unidade = porMil() ? 1000 : 1;
	const tiles = `<div class="tiles">
		<div class="tile"><p class="eyebrow">Hospedagem e transporte</p><div class="big">${brl(plan)}</div><div class="sub">${voos ? `Voos ${brl(voos)} · ` : ''}hotéis ${brl(totH)}${outros ? ` · outros trechos ${brl(outros)}` : ''}</div><div class="src">${esc(S.viagem.notaValores || 'Valores lançados nas abas Hospedagem e Transporte')}</div></div>
		<div class="tile"><p class="eyebrow">Gastos lançados</p><div class="big">${brl(totB)}</div><div class="sub">${umaMoeda() ? '' : `${loc(totL)} · `}${plural(gs.length, 'lançamento', 'lançamentos')}</div><div class="src">${umaMoeda() ? 'Tudo na mesma moeda' : 'Convertidos pela cotação ao lado'}</div></div>
		<div class="tile"><p class="eyebrow">Cotação</p>${umaMoeda() ? `<div class="big">—</div><div class="sub">Viagem numa moeda só (${esc(casa())}) · ${editBtn('data-acao="editar-cotacao"', 'Mudar as moedas', 'Mudar')}</div>`
			: `<div class="big">${brl(cotacao() * unidade)}</div><div class="sub">por ${loc(unidade)} · ${editBtn('data-acao="editar-cotacao"', 'Atualizar a cotação', 'Atualizar')}</div><div class="src">${esc(S.viagem.cotacaoFonte || '')}</div>`}</div>
	</div>`;

	const moedas = umaMoeda() ? '' : `<div class="flabel c2"><span id="moeda-lbl">Moeda</span><span class="seg-toggle" role="group" aria-labelledby="moeda-lbl"><button type="button" data-moeda="${esc(local())}" aria-pressed="${f.moeda === local()}">${esc(simboloMoeda(local()))} ${esc(local())}</button><button type="button" data-moeda="${esc(casa())}" aria-pressed="${f.moeda === casa()}">${esc(simboloMoeda(casa()))} ${esc(casa())}</button></span></div>`;
	const form = `<form class="panel form" id="gasto-form" autocomplete="off">
			<h3 class="c6">Lançar gasto</h3>
			<label class="c2">Valor<input id="g-valor" type="text" inputmode="decimal" data-bind="gForm.valor" value="${esc(f.valor)}" placeholder="${MOEDAS_POR_MIL.has(f.moeda) ? '1.200' : '45,90'}" required></label>
			${moedas}
			<label class="c2">Categoria<select id="g-cat" data-bind="gForm.categoria">${GASTO_CATS.map(c => `<option ${c === f.categoria ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
			<label class="c2">Pagamento<select id="g-pag" data-bind="gForm.pagamento">${pagamentos().map(p => `<option ${p === f.pagamento ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
			<label class="c4 wide">Dia<select id="g-dia" data-bind="gForm.dia"><option value="antes" ${f.dia === 'antes' ? 'selected' : ''}>Antes da viagem</option>${days.map(d => `<option value="${d.data}" ${d.data === f.dia ? 'selected' : ''}>${dm(d.data)} ${ds(d.data)} · ${esc(d.local || (d.cidades || []).join('/'))}</option>`).join('')}</select></label>
			<label class="c6">Descrição<input id="g-desc" type="text" data-bind="gForm.descricao" value="${esc(f.descricao)}" placeholder="Ex.: almoço no mercado"></label>
			<div class="form-actions"><button class="btn primary" type="submit">Lançar gasto</button><span class="form-hint" id="g-dica">${dicaConversao()}</span></div>
		</form>`;

	const byCat = {};
	gs.forEach(g => { byCat[g.categoria || 'Outros'] = (byCat[g.categoria || 'Outros'] || 0) + emCasa(g); });
	const catRows = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
	const maxC = Math.max(1, ...catRows.map(x => x[1]));
	const cats = catRows.length ? `<div class="cats">${catRows.map(([c, v]) => `<div class="cat"><span>${esc(c)}</span><div class="cat-track"><div class="cat-fill" style="width:${(v / maxC * 100).toFixed(1)}%"></div></div><span class="cat-val">${brl(v)}${umaMoeda() ? '' : `<small>${loc(cotacao() ? v / cotacao() : 0)}</small>`}</span></div>`).join('')}</div>`
		: '<p class="empty-chart">Os totais por categoria aparecem aqui conforme os gastos forem lançados.</p>';

	const perDay = days.map(d => ({ d, v: gs.filter(g => g.dia === d.data).reduce((s, g) => s + emCasa(g), 0) }));
	const maxD = Math.max(0, ...perDay.map(x => x.v));
	const dayChart = maxD > 0 ? `<div class="daychart" style="margin-top:22px"><span class="daychart-top">${brl(maxD)}</span>
			<div class="daychart-plot">${perDay.map(x => `<button class="dc-col" data-day="${x.d.data}" data-goview="roteiro" data-tip="${dm(x.d.data)} ${ds(x.d.data)}&#10;${brl(x.v)}" aria-label="${dm(x.d.data)}: ${brl(x.v)}"><span class="dc-bar" style="height:${(x.v / maxD * 100).toFixed(1)}%"></span></button>`).join('')}</div>
			<div class="daychart-x" aria-hidden="true">${perDay.map(x => `<span>${x.d.data.slice(8, 10)}</span>`).join('')}</div></div>`
		: '<p class="empty-chart">O gráfico por dia aparece quando houver lançamentos nos dias da viagem.</p>';

	const groups = {};
	gs.forEach(g => { (groups[g.dia || 'antes'] = groups[g.dia || 'antes'] || []).push(g); });
	const order = Object.keys(groups).sort((a, b) => a === 'antes' ? -1 : b === 'antes' ? 1 : a < b ? -1 : 1);
	const list = order.length ? `<div class="glist">${order.map(k => {
		const items = groups[k];
		const sum = items.reduce((s, g) => s + emCasa(g), 0);
		const dia = S.dias.find(d => d.data === k);
		return `<div class="gday"><h4>${k === 'antes' || !ehData(k) ? 'Antes da viagem' : `${dm(k)} ${ds(k)}${dia ? ` · ${esc(dia.local || (dia.cidades || []).join('/'))}` : ''}`}<span>${brl(sum)}</span></h4>${items.map(g => {
			const outra = g.moeda === casa() ? (umaMoeda() ? '' : loc(emLocal(g))) : brl(emCasa(g));
			return `<div class="grow"><div><div class="t">${esc(g.descricao || g.categoria)}</div><div class="m">${esc(g.categoria || '')}${g.pagamento ? ` · ${esc(g.pagamento)}` : ''}</div></div>
				<div class="v">${dinheiro(g.valor, g.moeda || casa())}${outra ? `<small>${outra}</small>` : ''}</div>
				<button class="btn small ghost" data-editar="gastos" data-id="${g.id}">Editar</button></div>`;
		}).join('')}</div>`;
	}).join('')}</div>` : `<p class="empty-chart">Nenhum gasto lançado ainda. Use o formulário para registrar o primeiro${umaMoeda() ? '' : `, em ${esc(local())} ou ${esc(casa())}`}.</p>`;

	return tiles + `<div class="g-grid"><div>${form}<div class="panel"><h3 style="margin-bottom:14px">Lançamentos</h3>${list}</div></div>
		<div><div class="panel"><h3 style="margin-bottom:14px">Por categoria</h3>${cats}</div><div class="panel"><h3>Por dia da viagem</h3>${dayChart}</div></div></div>`;
}
function dicaConversao() {
	const f = S.gForm, n = lerNumero(f.valor);
	if (umaMoeda()) return '';
	if (!f.valor || !isFinite(n)) return `Valores em ${local()} são convertidos para ${casa()} pela cotação.`;
	return f.moeda === local() ? `≈ ${brl(n * cotacao())}` : `≈ ${loc(cotacao() ? n / cotacao() : 0)}`;
}

/* ---------- PENDÊNCIAS ---------- */
const LUPA = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>';

function pendItem(p, showDate = true) {
	const q = conversaDa(p.id);
	const estado = q ? q.status : '';
	const rotulo = !q ? 'Perguntar ao Claude' : estado === 'aguardando' ? 'O Claude está pesquisando' : estado === 'erro' ? 'O Claude não conseguiu responder' : 'Ver a resposta do Claude';
	return `<li class="chk${p.feito ? ' done' : ''}"><input type="checkbox" id="pk-${esc(p.id)}" data-toggle="${esc(p.id)}" ${p.feito ? 'checked' : ''} aria-label="${esc(p.texto)}">
		<label for="pk-${esc(p.id)}"><span class="t">${esc(p.texto)}</span>${p.detalhe ? `<span class="d">${esc(p.detalhe)}</span>` : ''}${p.feito ? `<span class="who">Resolvida${p.feitoEm ? ' em ' + dm(String(p.feitoEm).slice(0, 10)) : ''}</span>` : ''}</label>
		<div class="side">${showDate && p.data ? `<button class="datechip" data-day="${p.data}" data-goview="roteiro" title="Abrir o dia no roteiro">${dm(p.data)} ${ds(p.data)}</button>` : ''}${showDate && !p.data ? '<span class="datechip">geral</span>' : ''}<button class="btn small ghost" data-editar="pendencias" data-id="${esc(p.id)}">Editar</button></div>
		<button class="lupa ${estado}" data-lupa="${esc(p.id)}" aria-label="${rotulo}" title="${rotulo}">${LUPA}<i aria-hidden="true"></i></button></li>`;
}

/* ---------- Perguntas ao Claude ---------- */
// A lupa de cada pendência abre a conversa com o Claude numa janela por cima da tela. Na primeira vez, a pergunta
// já sai ("como resolvo esta pendência?", com a viagem inteira de contexto); a tarefa PERGUNTAR pesquisa e responde
// em viagens/{id}/perguntas, e a janela mostra a resposta, com a caixa para continuar perguntando.
const conversaDa = pid => S.perguntas.filter(q => q.pendenciaId === pid).sort((a, b) => String(b.criadaEm || '').localeCompare(String(a.criadaEm || '')))[0];
const horaDe = iso => iso ? String(iso).slice(11, 16).replace(':', 'h') : '';
const minutosDesde = iso => { const t = Date.parse(iso || ''); return isNaN(t) ? Infinity : (Date.now() - t) / 60000; };

// A janela aberta: { pid, erro }. A conversa em si vem sempre de S.perguntas, pela pendência.
let conversa = null;

async function abrirConversa(pid) {
	const p = S.pendencias.find(x => x.id === pid);
	if (!p) return;
	conversa = { pid, erro: null, enviando: false };
	const el = document.createElement('div');
	el.className = 'modal-bg';
	el.id = 'conversa';
	el.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="conversa-titulo">
		<header><div style="min-width:0"><p class="eyebrow">${LUPA} Perguntar ao Claude</p><h2 id="conversa-titulo">${esc(p.texto)}</h2>
			<p class="sub">${p.data ? `${dataLonga(p.data)}` : 'Pendência geral'}${p.categoria ? ` · ${esc(p.categoria)}` : ''}</p></div>
			<button class="btn ghost small" data-conv="fechar">Fechar</button></header>
		<div class="modal-body" id="conversa-msgs"></div>
		<footer><div class="cl-st" id="conversa-estado"></div>
			<div class="modal-input"><textarea id="conversa-texto" rows="2" aria-label="Continuar perguntando" placeholder="Continuar perguntando…"></textarea>
			<button class="btn primary" data-conv="enviar">Enviar</button></div>
			<div class="modal-acts" id="conversa-acoes"></div></footer>
	</div>`;
	document.body.appendChild(el);
	document.body.classList.add('com-folha');
	el.addEventListener('click', cliqueNaConversa);
	const caixa = el.querySelector('#conversa-texto');
	caixa.addEventListener('keydown', ev => {
		if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); enviarDaConversa(); }
	});
	caixa.addEventListener('input', () => { caixa.style.height = 'auto'; caixa.style.height = `${Math.min(140, caixa.scrollHeight)}px`; });
	atualizarConversa(true);
	if (!conversaDa(pid)) {
		// Primeira vez: a pendência já vai como pergunta.
		conversa.enviando = true;
		atualizarConversa();
		await enviarPergunta({ pendenciaId: p.id, data: p.data || null, titulo: p.texto, texto: '' });
		if (conversa) { conversa.enviando = false; atualizarConversa(true); }
	} else if (!matchMedia('(max-width: 900px)').matches) {
		el.querySelector('#conversa-texto').focus();
	}
}

function fecharConversa() {
	document.getElementById('conversa')?.remove();
	conversa = null;
	if (!folha.aberta) document.body.classList.remove('com-folha');
}

// Redesenha só as mensagens, o estado e os botões; a caixa de texto fica como está (com o que ele estiver escrevendo).
function atualizarConversa(rolarParaOFim) {
	if (!conversa) return;
	const el = document.getElementById('conversa');
	if (!el) return;
	const q = conversaDa(conversa.pid);
	const msgs = el.querySelector('#conversa-msgs');
	const perto = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 80;
	const esperando = conversa.enviando || (q && q.status === 'aguardando');
	const corpo = (q ? q.mensagens || [] : []).map(m => m.autor === 'claude'
		? `<div class="msg claude-msg">${mdCurto(m.texto)}${(m.fontes || []).length ? `<p class="fontes">Fontes: ${m.fontes.map(f => `<a href="${esc(f.url)}">${esc(f.titulo || f.url)}</a>`).join(' · ')}</p>` : ''}</div>`
		: `<div class="msg eu-msg">${m.texto ? esc(m.texto) : 'Como resolvo esta pendência?'}</div>`).join('');
	const parado = q && q.status === 'aguardando' && minutosDesde(q.atualizadaEm) > 15;
	const espera = esperando && !parado ? `<div class="msg pesquisando"><span class="spin" aria-hidden="true"></span><div><b>O Claude está pesquisando.</b><br>Ele recebe a viagem inteira como contexto e responde em alguns minutos. Pode fechar: a resposta fica aqui, e a lupa da pendência fica verde.</div></div>` : '';
	msgs.innerHTML = corpo + espera || '<p class="empty-field">Enviando a pergunta…</p>';
	let estado = '';
	if (conversa.erro) estado = `<span class="err">Não deu para perguntar: ${esc(conversa.erro)}</span>`;
	else if (q && q.status === 'erro') estado = `<span class="err">O Claude não conseguiu responder${q.erro ? `: ${esc(q.erro)}` : ''}.</span>`;
	else if (parado) estado = `Ainda sem resposta (pedido às ${horaDe(q.atualizadaEm)}).`;
	else if (q && q.status === 'respondida') {
		const ultima = (q.mensagens || []).slice().reverse().find(m => m.autor === 'claude');
		estado = ultima && ultima.em ? `Respondida em ${dm(String(ultima.em).slice(0, 10))}, ${horaDe(ultima.em)}.` : '';
	}
	el.querySelector('#conversa-estado').innerHTML = estado;
	const caixa = el.querySelector('#conversa-texto');
	caixa.disabled = !!esperando && !parado;
	caixa.placeholder = caixa.disabled ? 'Esperando a resposta…' : (q ? 'Continuar perguntando…' : 'O que você quer saber sobre esta pendência?');
	el.querySelector('[data-conv="enviar"]').disabled = caixa.disabled;
	const conf = q && S.confirmDel === 'q:' + q.id;
	el.querySelector('#conversa-acoes').innerHTML = [
		(parado || (q && q.status === 'erro') || (conversa.erro && !q)) ? '<button class="btn small" data-conv="de-novo">Pedir de novo</button>' : '',
		q ? `<button class="btn small ${conf ? 'danger' : 'ghost'}" data-conv="apagar">${conf ? 'Confirmar: apagar' : 'Apagar a conversa'}</button>` : '',
	].join('');
	if (rolarParaOFim || perto) msgs.scrollTop = msgs.scrollHeight;
}

async function cliqueNaConversa(ev) {
	if (ev.target.id === 'conversa') { fecharConversa(); return; }
	const b = ev.target.closest('[data-conv]');
	if (!b || !conversa) return;
	const q = conversaDa(conversa.pid);
	const acao = b.dataset.conv;
	if (acao !== 'apagar' && S.confirmDel) { S.confirmDel = null; atualizarConversa(); }
	if (acao === 'fechar') { fecharConversa(); return; }
	if (acao === 'enviar') { enviarDaConversa(); return; }
	if (acao === 'de-novo') {
		b.disabled = true;
		if (!q) { conversa.erro = null; abrirDeNovo(); return; }
		const r = await chamar('PedirDeNovo', jsonAscii({ id: q.id }));
		if (!r || !r.ok) { conversa.erro = (r && r.erro) || 'erro desconhecido'; atualizarConversa(); return; }
		Object.assign(q, { status: 'aguardando', atualizadaEm: agoraIso(), erro: null });
		conversa.erro = r.pedido ? null : (r.erroPedido || 'o pedido não saiu');
		desenhar(); atualizarConversa(true); vigiarRespostas();
		return;
	}
	if (acao === 'apagar' && q) {
		const k = 'q:' + q.id;
		if (S.confirmDel !== k) { S.confirmDel = k; atualizarConversa(); return; }
		S.confirmDel = null;
		if (await apagarItem('perguntas', q.id, 'Conversa apagada.')) fecharConversa();
	}
}

function abrirDeNovo() {
	const pid = conversa.pid;
	fecharConversa();
	abrirConversa(pid);
}

async function enviarDaConversa() {
	if (!conversa) return;
	const caixa = document.getElementById('conversa-texto');
	const texto = (caixa.value || '').trim();
	const q = conversaDa(conversa.pid);
	if (!texto && q) { aviso('Escreva a pergunta.'); caixa.focus(); return; }
	const p = S.pendencias.find(x => x.id === conversa.pid);
	conversa.enviando = true;
	atualizarConversa(true);
	const ok = await enviarPergunta(q ? { id: q.id, texto } : { pendenciaId: p.id, data: p.data || null, titulo: p.texto, texto });
	if (!conversa) return;
	conversa.enviando = false;
	if (ok) { caixa.value = ''; caixa.style.height = ''; }
	atualizarConversa(true);
}

async function enviarPergunta(dados) {
	let r;
	try { r = await chamar('Perguntar', jsonAscii(dados)); } catch (e) { r = { erro: String(e && e.message || e) }; }
	if (!r || !r.ok) {
		const erro = (r && r.erro) || 'erro desconhecido';
		if (conversa) conversa.erro = erro; else aviso(`Não deu para perguntar: ${erro}.`);
		return false;
	}
	const agora = agoraIso();
	const msg = { autor: 'eu', texto: dados.texto, em: agora };
	let q = S.perguntas.find(x => x.id === r.id);
	if (q) Object.assign(q, { mensagens: [...(q.mensagens || []), msg], status: 'aguardando', atualizadaEm: agora, erro: null });
	else {
		q = { id: r.id, pendenciaId: dados.pendenciaId || null, data: dados.data || null, titulo: dados.titulo, status: 'aguardando', mensagens: [msg], criadaEm: agora, atualizadaEm: agora, erro: null };
		S.perguntas.push(q);
	}
	if (conversa) conversa.erro = r.pedido ? null : `a pergunta ficou guardada, mas o pedido ao Claude não saiu (${r.erroPedido || 'erro desconhecido'})`;
	desenhar();
	vigiarRespostas();
	return true;
}

// Botão voltar do Android e Esc: fecham a janela da conversa antes de qualquer outra coisa.
const voltarDaFolha = window.voltar;
window.voltar = () => {
	if (conversa) { fecharConversa(); return true; }
	return voltarDaFolha ? voltarDaFolha() : false;
};
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && conversa) fecharConversa(); });

// Enquanto alguma pergunta espera resposta, a tela confere a cada 15 s (só com a tela visível).
let vigia = 0;
const assinatura = q => `${q.status}|${(q.mensagens || []).length}`;
function vigiarRespostas() {
	if (vigia || !S.perguntas.some(q => q.status === 'aguardando')) return;
	vigia = setInterval(async () => {
		if (document.hidden) return;
		let r;
		try { r = await chamar('LerPerguntas'); } catch { return; }
		if (!r || !r.ok) return;
		const antes = new Map(S.perguntas.map(q => [q.id, assinatura(q)]));
		const mudou = r.perguntas.length !== S.perguntas.length || r.perguntas.some(q => antes.get(q.id) !== assinatura(q));
		const chegou = r.perguntas.find(q => q.status === 'respondida' && antes.has(q.id) && antes.get(q.id) !== assinatura(q));
		S.perguntas = r.perguntas;
		if (chegou && !(conversa && conversaDa(conversa.pid) && conversaDa(conversa.pid).id === chegou.id)) aviso(`O Claude respondeu: ${chegou.titulo}`);
		if (mudou) { desenhar(); atualizarConversa(); }
		if (!S.perguntas.some(q => q.status === 'aguardando')) { clearInterval(vigia); vigia = 0; }
	}, 15000);
}

function viewPendencias() {
	const all = sortedPend();
	const done = all.filter(p => p.feito).length;
	const list = all.filter(p => S.pendFilter === 'todas' ? true : S.pendFilter === 'feitas' ? p.feito : !p.feito);
	const cats = PEND_CATS.concat([...new Set(all.map(p => p.categoria || 'Outros'))].filter(c => !PEND_CATS.includes(c)));
	const body = cats.map(c => {
		const items = list.filter(p => (p.categoria || 'Outros') === c);
		if (!items.length) return '';
		return `<div class="pcat"><h3>${esc(c)} <span>${items.length}</span></h3><ul class="checks">${items.map(p => pendItem(p)).join('')}</ul></div>`;
	}).join('') || `<p class="empty-chart">${S.pendFilter === 'feitas' ? 'Nada resolvido ainda.' : 'Nenhuma pendência aberta. Tudo pronto.'}</p>`;
	const f = S.pForm;
	const form = `<form class="panel form" id="pend-form" autocomplete="off" style="grid-template-columns:minmax(0,1fr)">
			<h3>Nova pendência</h3>
			<label class="c6">O que precisa ser feito<input id="p-texto" type="text" data-bind="pForm.texto" value="${esc(f.texto)}" placeholder="Ex.: reservar o restaurante" required></label>
			<label class="c6">Dia relacionado<select id="p-dia" data-bind="pForm.data">${opcoesDeDia('Nenhum (geral)').map(([v, r]) => `<option value="${v}" ${v === f.data ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></label>
			<label class="c6">Tipo<select id="p-cat" data-bind="pForm.categoria">${PEND_CATS.map(c => `<option ${c === f.categoria ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
			<div class="form-actions"><button class="btn primary" type="submit">Adicionar</button></div>
		</form>`;
	return `<div class="progress"><span><b>${done}</b> de <b>${all.length}</b> resolvidas</span><div class="pbar" role="progressbar" aria-valuemin="0" aria-valuemax="${all.length}" aria-valuenow="${done}"><i style="width:${all.length ? (done / all.length * 100).toFixed(1) : 0}%"></i></div></div>
		<div class="pgrid"><div>
			<div class="filters" role="group" aria-label="Filtrar">${[['abertas', `Abertas (${all.length - done})`], ['feitas', `Resolvidas (${done})`], ['todas', 'Todas']].map(([k, l]) => `<button class="chip" data-pfilter="${k}" aria-pressed="${S.pendFilter === k}">${l}</button>`).join('')}</div>
			${body}</div><div>${form}</div></div>`;
}
const opcoesDeDia = rotuloVazio => [['', rotuloVazio], ...diasOrdenados().map(d => [d.data, `${dm(d.data)} ${ds(d.data)} · ${d.local || (d.cidades || []).join('/') || 'dia'}`])];

/* ---------- AJUSTES ---------- */
function viewAjustes() {
	const v = S.viagem;
	const dd = (k, x) => `<dt>${k}</dt><dd>${x}</dd>`;
	const cotTxt = umaMoeda() ? `${esc(casa())} (uma moeda só)` : `${esc(local())} → ${esc(casa())} · ${brl(cotacao() * (porMil() ? 1000 : 1))} por ${loc(porMil() ? 1000 : 1)}`;
	const cidades = S.cidadesEmOrdem.map(n => {
		const c = cidade(n);
		return `<div class="cidade" style="--c:${c.cor}"><div class="ktile" lang="ja">${esc(c.sigla)}</div><div><b>${esc(n)}</b><div class="sub">${c.temLocal ? `${esc(c.local)}${c.leitura ? ` · ${esc(c.leitura)}` : ''}${c.romaji ? ` · ${esc(c.romaji)}` : ''}` : 'Sem nome local'}</div></div>${editBtn(`data-cidade="${esc(n)}"`, `Editar ${n}`)}</div>`;
	}).join('');
	const conf = S.confirmApagarViagem;
	return `<div class="sec-head"><h2 class="h">Ajustes da viagem</h2></div>
		<div class="aj-grid">
			<div class="panel"><header style="display:flex;justify-content:space-between;align-items:center"><h3>Viagem</h3>${editBtn('data-acao="editar-viagem"', 'Editar a viagem')}</header>
				<dl class="dl">
					${dd('Nome', esc(v.nome))}
					${dd('Datas', ehData(v.inicio) ? `${dma(v.inicio)} a ${dma(v.fim)} · ${plural(diasEntre(v.inicio, v.fim) + 1, 'dia', 'dias')}` : '—')}
					${dd('Cidades', esc((v.destinos || []).join(' · ') || '—'))}
					${dd('Moedas', cotTxt)}
					${v.cotacaoFonte ? dd('Fonte da cotação', esc(v.cotacaoFonte)) : ''}
					${dd('Pagamentos', esc(pagamentos().join(' · ')))}
					${v.notaValores ? dd('Valores', esc(v.notaValores)) : ''}
					${dd('Fusos', `${esc(v.fusoOrigem || '—')} → ${esc(v.fusoDestino || '—')}`)}
					${dd('Id', `<span class="mono">${esc(v.id)}</span>`)}
				</dl></div>
			<div class="panel"><h3>Cidades</h3><p class="form-hint" style="margin:4px 0 0">Nome local (ex.: 東京), leitura e cor de cada cidade, para a placa do roteiro.</p>
				<div class="cidades">${cidades || '<p class="empty-field">As cidades aparecem aqui quando houver hospedagens ou dias com cidade.</p>'}</div>
				<div class="toolbar" style="margin:12px 0 0"><button class="add-btn" data-cidade="">+ Cidade</button></div></div>
			<div class="panel"><h3>Arquivo da viagem</h3>
				<p style="color:var(--ink-2);font-size:13.5px">Gera um .json com tudo (roteiro, hotéis, trechos, pendências e gastos) e abre o compartilhar do Android. Serve de cópia de segurança e para mandar ao Claude revisar ou completar; a versão que ele devolver entra pela tela inicial, em <b>Importar arquivo</b>.</p>
				<button class="btn primary" data-acao="exportar">Exportar arquivo</button></div>
			<div class="panel danger-zone"><h3>Apagar a viagem</h3>
				<p>Apaga a viagem inteira deste app e da nuvem. Exporte o arquivo antes se quiser guardar uma cópia.</p>
				<button class="btn danger" data-acao="apagar-viagem">${conf === 0 ? 'Apagar a viagem' : conf === 1 ? 'Tem certeza? Toque de novo' : 'Apagando…'}</button></div>
		</div>`;
}

/* ================= Folhas de edição ================= */
function campos(col, novo) {
	switch (col) {
		case 'dias': return [
			{ chave: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true, somenteLeitura: !novo, largura: 'c2' },
			{ chave: 'cidades', rotulo: 'Cidades do dia', tipo: 'lista', exemplo: 'Tokyo, Hakone', dica: 'Na ordem; duas ou mais = dia de troca de cidade.', largura: 'c4' },
			{ chave: 'local', rotulo: 'Local (resumo)', exemplo: 'Tokyo/Hakone', dica: 'Opcional. Sem ele, vale a lista de cidades.' },
			{ chave: 'roteiro', rotulo: 'Roteiro', tipo: 'area', dica: 'A primeira frase vira o título do dia.' },
			{ chave: 'alimentacao', rotulo: 'Alimentação', tipo: 'area' },
			{ chave: 'anotacoes', rotulo: 'Anotações', tipo: 'area', dica: 'Uma ideia por linha. Comece com ⚠ para destacar.' },
			{ chave: 'checkInOut', rotulo: 'Check-in e check-out', tipo: 'area', dica: 'Uma linha para cada.' },
		];
		case 'hospedagens': return [
			{ chave: 'cidade', rotulo: 'Cidade', obrigatorio: true, largura: 'c2' },
			{ chave: 'nome', rotulo: 'Nome do hotel', largura: 'c4' },
			{ chave: 'bateVolta', rotulo: 'Bate-volta, sem pernoite', tipo: 'sim' },
			{ chave: 'checkin', rotulo: 'Check-in', tipo: 'data', obrigatorio: true, largura: 'c2' },
			{ chave: 'noites', rotulo: 'Noites', tipo: 'inteiro', largura: 'c2' },
			{ chave: 'valor', rotulo: `Valor (${casa()})`, tipo: 'dinheiro', largura: 'c2' },
			{ chave: 'plataforma', rotulo: 'Reservado em', exemplo: 'Booking', largura: 'c2' },
			{ chave: 'reserva', rotulo: 'Código da reserva', largura: 'c2' },
			{ chave: 'endereco', rotulo: 'Endereço', largura: 'c2', dica: 'Usado no "Abrir no mapa".' },
			{ chave: 'anotacoes', rotulo: 'Anotações', tipo: 'area', dica: 'Uma linha começando com "ESTAÇÃO:" aparece no roteiro.' },
		];
		case 'transportes': return [
			{ chave: 'modo', rotulo: 'Meio', tipo: 'opcoes', opcoes: MODOS, largura: 'c2' },
			{ chave: 'de', rotulo: 'De', obrigatorio: true, largura: 'c2' },
			{ chave: 'para', rotulo: 'Para', obrigatorio: true, largura: 'c2' },
			{ chave: 'dataPartida', rotulo: 'Data de saída', tipo: 'data', obrigatorio: true, largura: 'c3' },
			{ chave: 'horaPartida', rotulo: 'Hora de saída', exemplo: '08:30', dica: 'HH:MM, ou um lembrete.', largura: 'c3' },
			{ chave: 'dataChegada', rotulo: 'Data de chegada', tipo: 'data', largura: 'c3' },
			{ chave: 'horaChegada', rotulo: 'Hora de chegada', exemplo: '11:10', largura: 'c3' },
			{ chave: 'empresa', rotulo: 'Empresa', exemplo: 'LATAM, JR…', largura: 'c2' },
			{ chave: 'reserva', rotulo: 'Reserva', largura: 'c2' },
			{ chave: 'valor', rotulo: `Valor (${casa()})`, tipo: 'dinheiro', largura: 'c2' },
			{ chave: 'anotacoes', rotulo: 'Anotações', tipo: 'area', dica: 'Escreva PENDENTE no começo de uma linha para marcar o trecho.' },
		];
		case 'pendencias': return [
			{ chave: 'texto', rotulo: 'O que precisa ser feito', obrigatorio: true },
			{ chave: 'detalhe', rotulo: 'Detalhe', tipo: 'area' },
			{ chave: 'data', rotulo: 'Dia relacionado', tipo: 'opcoes', opcoes: () => opcoesDeDia('Nenhum (geral)') },
			{ chave: 'categoria', rotulo: 'Tipo', tipo: 'opcoes', opcoes: PEND_CATS },
		];
		case 'gastos': return [
			{ chave: 'valor', rotulo: 'Valor', tipo: 'dinheiro', obrigatorio: true, largura: 'c2' },
			{ chave: 'moeda', rotulo: 'Moeda', tipo: 'opcoes', opcoes: umaMoeda() ? [casa()] : [local(), casa()], largura: 'c2' },
			{ chave: 'categoria', rotulo: 'Categoria', tipo: 'opcoes', opcoes: GASTO_CATS, largura: 'c2' },
			{ chave: 'pagamento', rotulo: 'Pagamento', tipo: 'opcoes', opcoes: pagamentos(), largura: 'c3' },
			{ chave: 'dia', rotulo: 'Dia', tipo: 'opcoes', opcoes: () => [['antes', 'Antes da viagem'], ...opcoesDeDia('').slice(1)], largura: 'c3' },
			{ chave: 'descricao', rotulo: 'Descrição' },
		];
	}
	return [];
}
const TEXTOS = {
	dias: { novo: 'Novo dia', editar: 'Editar dia', criado: 'Dia adicionado.', apagado: 'Dia apagado.' },
	hospedagens: { novo: 'Nova hospedagem', editar: 'Editar hospedagem', criado: 'Hospedagem adicionada.', apagado: 'Hospedagem apagada.' },
	transportes: { novo: 'Novo trecho', editar: 'Editar trecho', criado: 'Trecho adicionado.', apagado: 'Trecho apagado.' },
	pendencias: { novo: 'Nova pendência', editar: 'Editar pendência', criado: 'Pendência adicionada.', apagado: 'Pendência apagada.' },
	gastos: { novo: 'Novo gasto', editar: 'Editar gasto', criado: 'Gasto lançado.', apagado: 'Gasto apagado.' },
};

function editarItem(col, id, foco) {
	const item = S[col].find(x => x.id === id);
	if (!item) return;
	abrirFolha({
		titulo: col === 'dias' ? `Dia ${dm(item.data)} · ${ds(item.data)}` : TEXTOS[col].editar,
		campos: campos(col, false), valores: item, foco,
		aoSalvar: async v => {
			if (col === 'transportes' && v.modo !== item.modo) v.icone = null;
			if (col === 'pendencias') v.data = v.data || null;
			const mudou = Object.fromEntries(Object.entries(v).filter(([k, x]) => JSON.stringify(x ?? null) !== JSON.stringify(item[k] ?? null)));
			if (!Object.keys(mudou).length) return true;
			return atualizarDoc(caminho(col, id), mudou, 'Salvo.');
		},
		aoApagar: () => apagarItem(col, id, TEXTOS[col].apagado),
	});
}

function novoItem(col, valores = {}) {
	const novos = {
		dias: { data: proximoDiaLivre() },
		hospedagens: { noites: 1, bateVolta: false, checkin: S.viagem.inicio },
		transportes: { modo: 'trem', dataPartida: S.selDay || S.viagem.inicio },
		pendencias: { categoria: 'Reservar ou comprar', data: '' },
	};
	abrirFolha({
		titulo: TEXTOS[col].novo,
		campos: campos(col, true), valores: { ...novos[col], ...valores },
		aoSalvar: async v => {
			if (col === 'dias') {
				if (S.dias.some(d => d.data === v.data)) { aviso('Esse dia já está no roteiro.'); return false; }
				const dados = { local: '', cidades: [], roteiro: '', alimentacao: '', anotacoes: '', checkInOut: '', ...v };
				const ok = await criarItem('dias', dados, v.data, TEXTOS.dias.criado);
				if (ok) { S.selDay = v.data; desenhar(); }
				return !!ok;
			}
			const ordem = Math.max(0, ...S[col].map(x => Number(x.ordem) || 0)) + 1;
			const dados = { ...v, ordem };
			if (col === 'pendencias') Object.assign(dados, { data: v.data || null, feito: false, feitoEm: null });
			if (col === 'transportes' && !dados.dataChegada) dados.dataChegada = dados.dataPartida;
			return !!(await criarItem(col, dados, null, TEXTOS[col].criado));
		},
	});
}
function proximoDiaLivre() {
	const have = new Set(S.dias.map(d => d.data));
	for (let d = S.viagem.inicio; ehData(d) && d <= S.viagem.fim; d = somarDias(d, 1)) if (!have.has(d)) return d;
	const ult = diasOrdenados().slice(-1)[0];
	return ult ? somarDias(ult.data, 1) : S.viagem.inicio;
}

function editarViagem() {
	const v = S.viagem;
	abrirFolha({
		titulo: 'Editar a viagem',
		valores: { ...v, cotacao: v.cotacao },
		campos: [
			{ chave: 'nome', rotulo: 'Nome da viagem', obrigatorio: true, largura: 'c4' },
			{ chave: 'marca', rotulo: 'Marca (até 3 letras)', exemplo: '日本', largura: 'c2' },
			{ chave: 'inicio', rotulo: 'Saída de casa', tipo: 'data', obrigatorio: true },
			{ chave: 'fim', rotulo: 'Volta para casa', tipo: 'data', obrigatorio: true },
			{ chave: 'destinos', rotulo: 'Cidades, na ordem', tipo: 'lista' },
			{ chave: 'moedaCasa', rotulo: 'Moeda de casa', tipo: 'opcoes', opcoes: todasAsMoedas, largura: 'c3' },
			{ chave: 'moedaLocal', rotulo: 'Moeda do destino', tipo: 'opcoes', opcoes: todasAsMoedas, largura: 'c3' },
			{ chave: 'cotacao', rotulo: 'Cotação: 1 unidade da moeda do destino, em moeda de casa', tipo: 'numero', dica: 'Ex.: 1 iene = 0,0318 real.' },
			{ chave: 'cotacaoFonte', rotulo: 'Fonte da cotação', exemplo: 'PTAX de 21/10/2026' },
			{ chave: 'formasPagamento', rotulo: 'Formas de pagamento', tipo: 'lista', exemplo: 'Dinheiro, Cartão, Suica/Pasmo' },
			{ chave: 'notaValores', rotulo: 'Nota sobre os valores', exemplo: 'Valores por pessoa', dica: 'Aparece no total de hospedagem e transporte, em Gastos.' },
			{ chave: 'fusoOrigem', rotulo: 'Fuso de casa', tipo: 'opcoes', opcoes: todosOsFusos },
			{ chave: 'fusoDestino', rotulo: 'Fuso do destino', tipo: 'opcoes', opcoes: todosOsFusos },
		],
		aoSalvar: async x => {
			if (x.fim < x.inicio) { aviso('A volta precisa ser depois da saída.'); return false; }
			x.marca = (x.marca || '').slice(0, 3);
			const mudou = Object.fromEntries(Object.entries(x).filter(([k, y]) => JSON.stringify(y ?? null) !== JSON.stringify(v[k] ?? null)));
			if (!Object.keys(mudou).length) return true;
			const ok = await atualizarDoc(caminho(), mudou, 'Viagem salva.');
			if (ok && mudou.nome) chamar('Titulo', jsonAscii({ titulo: mudou.nome }));
			return ok;
		},
	});
}

function editarCotacao() {
	if (umaMoeda()) { editarViagem(); return; }
	const unidade = porMil() ? 1000 : 1;
	abrirFolha({
		titulo: 'Cotação',
		valores: { valor: Math.round(cotacao() * unidade * 10000) / 10000, cotacaoFonte: S.viagem.cotacaoFonte || '' },
		campos: [
			{ chave: 'valor', rotulo: `Quanto vale ${loc(unidade)} em ${casa()}`, tipo: 'numero', obrigatorio: true, exemplo: porMil() ? '31,80' : '5,40' },
			{ chave: 'cotacaoFonte', rotulo: 'Fonte', exemplo: 'PTAX de hoje, casa de câmbio…' },
		],
		aoSalvar: async x => {
			if (!(x.valor > 0)) { aviso('Digite um valor maior que zero.'); return false; }
			return atualizarDoc(caminho(), { cotacao: x.valor / unidade, cotacaoFonte: x.cotacaoFonte }, 'Cotação atualizada.');
		},
	});
}

function editarCidade(nome) {
	const meta = (S.viagem.cidades || {})[nome] || {};
	abrirFolha({
		titulo: nome ? `Cidade: ${nome}` : 'Nova cidade',
		valores: { nome, ...meta, cor: meta.cor || cidade(nome).cor.replace(/^var\(.*\)$/, '#8A90A2') },
		campos: [
			{ chave: 'nome', rotulo: 'Nome (como aparece nas hospedagens e nos dias)', obrigatorio: true, somenteLeitura: !!nome },
			{ chave: 'nomeLocal', rotulo: 'Nome local', exemplo: '東京', largura: 'c3' },
			{ chave: 'leitura', rotulo: 'Leitura', exemplo: 'とうきょう', largura: 'c3' },
			{ chave: 'romaji', rotulo: 'Em letras latinas', exemplo: 'TŌKYŌ', largura: 'c3' },
			{ chave: 'cor', rotulo: 'Cor', tipo: 'cor', largura: 'c3' },
		],
		aoSalvar: async x => {
			const n = nome || x.nome;
			const cidades = { ...(S.viagem.cidades || {}) };
			cidades[n] = { nomeLocal: x.nomeLocal || '', leitura: x.leitura || '', romaji: x.romaji || '', cor: x.cor || '' };
			return atualizarDoc(caminho(), { cidades }, 'Cidade salva.');
		},
		aoApagar: nome && (S.viagem.cidades || {})[nome] ? async () => {
			const cidades = { ...(S.viagem.cidades || {}) };
			delete cidades[nome];
			return atualizarDoc(caminho(), { cidades }, 'Nome local removido.');
		} : null,
		rotuloApagar: 'Tirar o nome local',
	});
}

function abrirMapa(id) {
	const h = S.hospedagens.find(x => x.id === id);
	if (!h) return;
	const busca = h.endereco || [h.nome, h.cidade].filter(Boolean).join(', ');
	chamar('AbrirLink', jsonAscii({ url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(busca)}` }));
}

/* ================= Gravação ================= */
function aplicar(cam, campos) {
	const p = cam.split('/');
	if (p.length === 2) Object.assign(S.viagem, campos);
	else { const item = S[p[2]].find(x => x.id === p[3]); if (item) Object.assign(item, campos); }
}
async function atualizarDoc(cam, campos, msg) {
	const r = await chamar('Atualizar', jsonAscii({ caminho: cam, campos }));
	if (!avisoGravacao(r, msg)) return false;
	aplicar(cam, campos);
	desenhar();
	return true;
}
async function criarItem(col, dados, id, msg) {
	const r = await chamar('Criar', jsonAscii({ colecao: col, id: id || undefined, dados }));
	if (!avisoGravacao(r, msg)) return null;
	S[col].push({ id: r.id, ...dados });
	desenhar();
	return r.id;
}
async function apagarItem(col, id, msg) {
	const r = await chamar('Apagar', caminho(col, id));
	if (!avisoGravacao(r, msg)) return false;
	S[col] = S[col].filter(x => x.id !== id);
	desenhar();
	return true;
}

/* ================= Eventos ================= */
main.addEventListener('click', async ev => {
	const el = ev.target.closest('button, [data-expand]');
	if (!el) return;
	const d = el.dataset;
	if (d.acao !== 'apagar-viagem' && S.confirmApagarViagem === 1) { S.confirmApagarViagem = 0; }

	if (d.expand) { S.expanded.has(d.expand) ? S.expanded.delete(d.expand) : S.expanded.add(d.expand); desenhar(); return; }
	if (d.day !== undefined && d.day !== '') {
		S.selDay = d.day;
		if (d.goview || S.view !== 'roteiro') mudarAba('roteiro', true); else desenhar();
		if (window.matchMedia('(max-width: 900px)').matches) {
			document.querySelector(`.dbtn[data-day="${d.day}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' });
			if (!el.classList.contains('dbtn')) document.querySelector('.sign')?.scrollIntoView({ block: 'start' });
		} else if (!el.classList.contains('dbtn') && !el.closest('.sign-nav')) {
			document.querySelector('.rot')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
		}
		return;
	}
	if (d.openleg || d.openhotel) {
		const k = d.openleg ? 't:' + d.openleg : 'h:' + d.openhotel;
		S.expanded.add(k);
		mudarAba(d.openleg ? 'transporte' : 'hospedagem');
		document.querySelector(`[data-expand="${CSS.escape(k)}"]`)?.scrollIntoView({ block: 'center' });
		return;
	}
	if (d.lupa) { abrirConversa(d.lupa); return; }
	if (d.editarDia) { editarItem('dias', d.editarDia, d.foco); return; }
	if (d.editar) { editarItem(d.editar, d.id); return; }
	if (d.novo) { novoItem(d.novo); return; }
	if (d.novapend) { novoItem('pendencias', { data: d.novapend }); return; }
	if (d.cidade !== undefined) { editarCidade(d.cidade); return; }
	if (d.mapa) { abrirMapa(d.mapa); return; }
	if (d.goview) { mudarAba(d.goview); return; }
	if (d.moeda) { S.gForm.moeda = d.moeda; desenhar(); return; }
	if (d.pfilter) { S.pendFilter = d.pfilter; desenhar(); return; }
	if (d.gastodia) { S.gForm.dia = d.gastodia; mudarAba('gastos'); setTimeout(() => document.getElementById('g-valor')?.focus(), 0); return; }
	switch (d.acao) {
		case 'recarregar': S.carregado = false; desenhar(); carregar(); break;
		case 'novo-dia': novoItem('dias'); break;
		case 'editar-viagem': editarViagem(); break;
		case 'editar-cotacao': editarCotacao(); break;
		case 'exportar': {
			el.disabled = true;
			const r = await chamar('Exportar');
			el.disabled = false;
			if (!r || !r.ok) aviso(`Não deu para exportar: ${(r && r.erro) || 'erro desconhecido'}.`);
			else if (r.doCache) aviso('Sem conexão: o arquivo saiu com o que está guardado no aparelho.');
			break;
		}
		case 'apagar-viagem':
			if (S.confirmApagarViagem === 0) { S.confirmApagarViagem = 1; desenhar(); return; }
			if (S.confirmApagarViagem === 1) {
				S.confirmApagarViagem = 2; desenhar();
				const r = await chamar('ApagarViagem');
				if (!r || !r.ok) { S.confirmApagarViagem = 0; aviso(`Não deu para apagar: ${(r && r.erro) || 'erro desconhecido'}.`); desenhar(); }
			}
			break;
	}
});
main.addEventListener('keydown', ev => {
	if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches && ev.target.matches('.brow-main')) { ev.preventDefault(); ev.target.click(); }
});
main.addEventListener('input', ev => {
	const t = ev.target;
	if (!t.dataset.bind) return;
	const [o, k] = t.dataset.bind.split('.');
	S[o][k] = t.value;
	if (k === 'valor') { const dica = document.getElementById('g-dica'); if (dica) dica.textContent = dicaConversao(); }
});
main.addEventListener('change', async ev => {
	const t = ev.target;
	if (t.dataset.bind) { const [o, k] = t.dataset.bind.split('.'); S[o][k] = t.value; return; }
	if (t.dataset.toggle) {
		const p = S.pendencias.find(x => x.id === t.dataset.toggle);
		if (!p) return;
		const feito = t.checked;
		const ok = await atualizarDoc(caminho('pendencias', p.id), feito ? { feito: true, feitoEm: agoraIso() } : { feito: false, feitoEm: null }, feito ? 'Pendência resolvida.' : 'Pendência reaberta.');
		if (!ok) t.checked = !feito;
	}
});
main.addEventListener('submit', async ev => {
	ev.preventDefault();
	const form = ev.target;
	if (form.id === 'gasto-form') {
		const f = S.gForm, v = lerNumero(f.valor);
		if (!isFinite(v) || v <= 0) { aviso(`Digite o valor, por exemplo ${MOEDAS_POR_MIL.has(f.moeda) ? '1.200' : '45,90'}.`); return; }
		const dados = { valor: v, moeda: umaMoeda() ? casa() : f.moeda, categoria: f.categoria, descricao: f.descricao.trim(), dia: f.dia || 'antes', pagamento: f.pagamento, criadoEm: agoraIso() };
		if (await criarItem('gastos', dados, null, `Gasto lançado: ${dinheiro(v, dados.moeda)}.`)) {
			S.gForm.valor = ''; S.gForm.descricao = ''; desenhar(); document.getElementById('g-valor')?.focus();
		}
	}
	if (form.id === 'pend-form') {
		const f = S.pForm, txt = f.texto.trim();
		if (!txt) { aviso('Escreva o que precisa ser feito.'); return; }
		const ordem = Math.max(0, ...S.pendencias.map(p => Number(p.ordem) || 0)) + 1;
		if (await criarItem('pendencias', { texto: txt, detalhe: '', data: f.data || null, categoria: f.categoria, feito: false, feitoEm: null, ordem }, null, 'Pendência adicionada.')) {
			S.pForm.texto = ''; desenhar();
		}
	}
});
document.querySelector('.tabs').addEventListener('click', ev => {
	const b = ev.target.closest('[data-view]');
	if (b) mudarAba(b.dataset.view);
});
function mudarAba(v, manterRolagem) {
	if (!VIEWS.includes(v)) return;
	S.view = v; S.confirmApagarViagem = 0;
	try { localStorage.setItem('viagens.aba', v); } catch { /* sem armazenamento */ }
	desenhar();
	if (!manterRolagem) window.scrollTo({ top: 0 });
	else document.querySelector('.tabs')?.scrollIntoView({ block: 'start' });
}

/* ================= Início ================= */
async function carregar() {
	let r;
	try { r = await chamar('LerViagem'); } catch (e) { r = { erro: String(e && e.message || e) }; }
	S.carregado = true;
	if (!r || r.erro || !r.viagem) { S.erro = (r && r.erro) || 'Erro desconhecido.'; if (!S.viagem) S.viagem = null; desenhar(); return; }
	S.erro = null;
	S.viagem = r.viagem; S.doCache = !!r.doCache;
	['dias', 'hospedagens', 'transportes', 'pendencias', 'gastos', 'perguntas'].forEach(c => { S[c] = r[c] || []; });
	S.dias.forEach(d => { if (!d.data) d.data = d.id; });
	const primeira = !S.jaDesenhou;
	S.jaDesenhou = true;
	desenhar();
	// Na primeira vez, a fileira de dias (no celular) já mostra o dia escolhido (hoje, durante a viagem).
	if (primeira) document.querySelector('.dbtn[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
	vigiarRespostas();
}
window.atualizar = carregar;
desenhar();
carregar();
