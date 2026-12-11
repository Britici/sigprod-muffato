// pm-checklist.js — Planejadas → Preventivas: abre o plano (checklist) da ocorrência e grava o resultado de cada item.
// Servidor: GET pmChecklistTela (leitura) e POST pmGravarChecklist (grava, só online).
function pmcAgora_() { var d = new Date(); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
var PMC = { dados: null, sel: {}, fotos: [], busy: false };
// Botões da tela -> valor gravado: OK=OK, REPARADO-OK=CORRIGI, NOK=CORRETIVA|PARAR (escolha obrigatória), NÃO SE APLICA=NA
var PMC_BTN = [['OK', 'OK'], ['CORRIGI', 'REPARADO - OK'], ['NOK', 'NOK'], ['NA', 'NÃO SE APLICA']];
var PMC_NOK = [['CORRETIVA', 'Abrir corretiva'], ['PARAR', 'Parar máquina']];
var PMC_NOME = { OK: 'OK', CORRIGI: 'REPARADO - OK', CORRETIVA: 'NOK — corretiva aberta', PARAR: 'NOK — máquina parada', NA: 'NÃO SE APLICA' };
function pmcBtn_(s) { return !s ? '' : (s.Resultado === 'CORRETIVA' || s.Resultado === 'PARAR' || s.nok) ? 'NOK' : (s.Resultado || ''); }
var PMC_FREQ = { Q: 'Quinzenal', M: 'Mensal', T: 'Trimestral', S: 'Semestral', A: 'Anual' };

function pmcEsc_(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

// Puro/testável: monta o corpo do POST a partir do estado. Retorna {erro} ou {body}.
// sel: {ID_Item:{Resultado,Observacao}}; itens: lista do servidor (itens já gravados ficam travados e não são reenviados).
function pmcMontarEnvio_(dados, sel, manutentor, finalizar, nFotos) {
  var itens = [], faltam = 0, nokSem = 0;
  (dados.itens || []).forEach(function (it) {
    if (it.Resultado) return;                       // já gravado
    var s = sel[it.ID_Item];
    if (!s || !s.Resultado) { faltam++; if (s && s.nok) nokSem++; return; }
    var obs = String(s.Observacao || '').trim();
    if (s.Resultado !== 'OK' && obs.length < 3) { itens.push({ _erro: it.ID_Item }); return; }
    var o = { ID_Item: it.ID_Item, Resultado: s.Resultado, Observacao: obs };
    itens.push(o);
  });
  if (nokSem) return { erro: 'Em NOK escolha: abrir corretiva ou parar a máquina.' };
  var semObs = itens.filter(function (x) { return x._erro; });
  if (semObs.length) return { erro: 'Descreva a observação (mín. 3 letras) nos itens que não estão OK. Em NÃO SE APLICA, diga o motivo.' };
  if (!String(manutentor || '').trim()) return { erro: 'Informe o manutentor.' };
  if (finalizar && faltam) return { erro: 'Faltam ' + faltam + ' item(ns) sem resultado. Para finalizar todos precisam ser preenchidos.' };
  if (!finalizar && !itens.length && !nFotos) return { erro: 'Nenhum item ou foto novos para salvar.' };
  return { body: { action: 'pmGravarChecklist', chave: dados.chave, itens: itens, finalizar: !!finalizar, manutentor: String(manutentor).trim() } };
}

function pmcAbrir_(chave) {
  if (PMC.busy) return;
  PMC.busy = true; PMC.sel = {}; PMC.fotos = []; PMC.ini = pmcAgora_();
  pmModal_('pmc-modal', 'Plano de manutenção', '<div class="empty"><p>Carregando…</p></div>', 760);
  apiGet({ action: 'pmChecklistTela', chave: chave }).then(function (r) {
    PMC.busy = false;
    if (!r || !r.ok) { pmModal_('pmc-modal', 'Plano de manutenção', '<div style="color:var(--red);padding:12px">' + pmcEsc_((r && (r.error || r.code)) || 'Sem resposta do servidor.') + '</div>', 760); return; }
    PMC.dados = r; pmcRender_();
  }).catch(function () {
    PMC.busy = false;
    pmModal_('pmc-modal', 'Plano de manutenção', '<div style="color:var(--red);padding:12px">Falha ao consultar o servidor.</div>', 760);
  });
}

function pmcSet_(id, btn) {
  var s = PMC.sel[id] || (PMC.sel[id] = {});
  if (btn === 'NOK') { s.nok = true; if (s.Resultado !== 'CORRETIVA' && s.Resultado !== 'PARAR') s.Resultado = ''; }
  else { s.nok = false; s.Resultado = btn; }
  pmcRender_();
}
function pmcNok_(id, res) { var s = PMC.sel[id] || (PMC.sel[id] = {}); s.nok = true; s.Resultado = res; pmcRender_(); }
// Fotos do plano (várias, no fim do checklist). Opcionais.
function pmcFoto_(input) {
  var arr = Array.prototype.slice.call(input.files || []).filter(function (f) { return /^image\//.test(f.type); }); input.value = '';
  var max = 10 - PMC.fotos.length - (PMC.dados.fotos || []).length;
  arr = arr.slice(0, Math.max(0, max));
  if (!arr.length) { pmToast_('Limite de 10 fotos por plano.', 'war', 4000); return; }
  Promise.all(arr.map(function (f) { return _compressFile(f).then(function (r) { return { file: f, b64: r.b64, dataUrl: r.dataUrl, url: '' }; }); }))
    .then(function (novas) { PMC.fotos = PMC.fotos.concat(novas); pmcRender_(); })
    .catch(function () { pmToast_('Não foi possível ler a foto.', 'er', 5000); });
}
function pmcFotoDel_(i) { PMC.fotos.splice(i, 1); pmcRender_(); }
// Sobe as fotos ainda não enviadas. Devolve false se alguma falhar (nada é gravado).
async function pmcSubirFotos_(dados) {
  var key = 'PM_' + String(dados.chave).replace(/[^A-Za-z0-9_\-]/g, '_');
  for (var i = 0; i < PMC.fotos.length; i++) {
    var f = PMC.fotos[i]; if (f.url) continue;
    var ext = (f.file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'jpg';
    var r = await apiPost({ action: 'uploadFoto', numero: key, fileName: key + '_' + Date.now() + '_' + (i + 1) + '.' + ext, mimeType: f.file.type || 'image/jpeg', base64: f.b64 }, true);
    if (!r || !r.ok) { pmToast_('Foto ' + (i + 1) + ' não enviada. Nada foi gravado; tente de novo.', 'er', 7000); return false; }
    f.url = r.fileUrl;
  }
  return true;
}
function pmcObs_(id, v) { var s = PMC.sel[id] || (PMC.sel[id] = {}); s.Observacao = v; }

function pmcRender_() {
  var d = PMC.dados; if (!d) return;
  var sc = document.getElementById('pmc-scroll'); var top = sc ? sc.scrollTop : 0;
  var tit = pmcEsc_(d.maquina) + (d.tag ? ' · ' + pmcEsc_(d.tag) : '') + ' — ' + pmcEsc_(PMC_FREQ[d.freq] || d.freq);
  var h = '<div style="font-size:13px;color:var(--txt2);margin-bottom:8px">' + pmcEsc_(d.sala) + ' · vence ' + pmcEsc_(fd(d.venc)) + ' · tolerância até ' + pmcEsc_(fd(d.tolAte)) +
    ' · modelo: ' + pmcEsc_((d.modelos || []).join(', ')) + (d.os ? ' · O.S. ' + pmcEsc_(d.os) : '') + '</div>';
  if (d.finalizada && !d.osConcluida) h += '<div style="color:var(--red);margin-bottom:8px">⚠ Checklist finalizado, mas a O.S. ainda não foi concluída. Confira o manutentor e os horários e clique em Finalizar.</div>';
  if (d.finalizada) h += '<div style="background:var(--bg2,#eee);padding:8px;border-radius:6px;margin-bottom:8px">✅ Finalizada em ' + pmcEsc_(fd(d.feitaEm)) + ' por ' + pmcEsc_(d.manutentor) + '.</div>';
  if (d.aguardandoAprovacao) h += '<div style="color:var(--red);margin-bottom:8px">⚠ ' + Number(d.aguardandoAprovacao) + ' item(ns) deste plano ainda aguardam aprovação do PCM.</div>';
  var grupo = '';
  (d.itens || []).forEach(function (it) {
    var g = (it.Disciplina || '') + (it.Sistema ? ' — ' + it.Sistema : '');
    if (g !== grupo) { grupo = g; h += '<div style="font-weight:700;margin:12px 0 4px">' + pmcEsc_(g) + '</div>'; }
    var travado = !!it.Resultado, s = PMC.sel[it.ID_Item] || {}, res = travado ? it.Resultado : s.Resultado, obs = travado ? it.Observacao : s.Observacao;
    h += '<div style="border:1px solid var(--bd,#ddd);border-radius:6px;padding:8px;margin-bottom:6px">' +
      '<div style="font-size:14px">' + pmcEsc_(it.Descricao) + ' <span style="color:var(--txt2);font-size:11px">[' + pmcEsc_(PMC_FREQ[it.Freq] || it.Freq) + ']</span></div>';
    if (it.Seguranca_EPI) h += '<div style="font-size:12px;color:var(--red)">⚠ ' + pmcEsc_(it.Seguranca_EPI) + '</div>';
    if (it.Obs_PCM) h += '<div style="font-size:12px;color:var(--txt2)">ℹ ' + pmcEsc_(it.Obs_PCM) + '</div>';
    h += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">';
    var bsel = travado ? (it.Resultado === 'CORRETIVA' || it.Resultado === 'PARAR' ? 'NOK' : it.Resultado) : pmcBtn_(s);
    PMC_BTN.forEach(function (r) {
      var on = bsel === r[0];
      h += '<button class="btn btn-sm ' + (on ? '' : 'btn-gh') + '" ' + (travado ? 'disabled ' : '') + 'onclick="pmcSet_(\'' + pmcEsc_(it.ID_Item) + '\',\'' + r[0] + '\')">' + r[1] + '</button>';
    });
    h += '</div>';
    if (bsel === 'NOK') {
      h += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;align-items:center"><span style="font-size:12px">Ação:</span>';
      PMC_NOK.forEach(function (r) {
        var on = res === r[0];
        h += '<button class="btn btn-sm ' + (on ? '' : 'btn-gh') + '" ' + (travado ? 'disabled ' : '') + 'onclick="pmcNok_(\'' + pmcEsc_(it.ID_Item) + '\',\'' + r[0] + '\')">' + r[1] + '</button>';
      });
      h += '</div>';
    }
    if (travado) h += '<div style="font-size:12px;margin-top:4px">Resultado: <strong>' + pmcEsc_(PMC_NOME[it.Resultado] || it.Resultado) + '</strong></div>';
    if (res && res !== 'OK') {
      h += '<input style="width:100%;margin-top:6px" placeholder="' + (res === 'NA' ? 'Motivo (obrigatório)' : 'Observação (obrigatória)') + '" ' + (travado ? 'disabled ' : '') + 'value="' + pmcEsc_(obs) + '" oninput="pmcObs_(\'' + pmcEsc_(it.ID_Item) + '\',this.value)">';
      if (travado && it.OS_Corretiva) h += '<div style="font-size:12px">O.S. corretiva: ' + pmcEsc_(it.OS_Corretiva) + '</div>';
    }
    h += '</div>';
  });
  if (!(d.itens || []).length) h += '<div class="empty"><p>Nenhum item aprovado para este plano.</p></div>';
  h += '<div style="font-weight:700;margin:14px 0 4px">Fotos do plano</div><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">';
  (d.fotos || []).forEach(function (u) { h += '<a href="' + pmcEsc_(u) + '" target="_blank" rel="noopener" style="font-size:12px">📷 foto salva</a>'; });
  PMC.fotos.forEach(function (f, i) { h += '<span><img src="' + pmcEsc_(f.dataUrl) + '" style="height:56px;border-radius:4px"><button class="btn btn-sm btn-gh" onclick="pmcFotoDel_(' + i + ')">×</button></span>'; });
  h += '<label class="btn btn-sm btn-gh" style="cursor:pointer">📷 Anexar fotos<input type="file" accept="image/*" multiple style="display:none" onchange="pmcFoto_(this)"></label></div>';
  var total = (d.itens || []).length, feitos = (d.itens || []).filter(function (it) { var x = PMC.sel[it.ID_Item]; return it.Resultado || (x && x.Resultado); }).length;
  var nome = (typeof CU !== 'undefined' && CU && CU.nome) || '';
  var rodape = (d.finalizada && d.osConcluida) ? '' :
    '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px"><label style="font-size:13px">Manutentor ' +
    '<input id="pmc-man" style="margin-left:4px" value="' + pmcEsc_(d.manutentorSel || nome) + '"></label>' +
    '<label style="font-size:13px">Início <input id="pmc-ini" type="time" value="' + pmcEsc_(PMC.ini || '') + '"></label>' +
    '<label style="font-size:13px">Fim <input id="pmc-fim" type="time" placeholder="ao finalizar"></label>' +
    '<span style="font-size:13px">' + feitos + '/' + total + ' itens</span>' +
    '<button class="btn btn-gh" onclick="pmcSalvar_(false)">Salvar parcial</button><button class="btn" ' + (feitos < total ? 'disabled title="Marque todos os itens para finalizar" ' : '') + 'onclick="pmcSalvar_(true)">Finalizar</button></div>';
  pmModal_('pmc-modal', tit, '<div id="pmc-scroll" style="max-height:70vh;overflow:auto">' + h + '</div>' + rodape, 760);
  var sc2 = document.getElementById('pmc-scroll'); if (sc2) sc2.scrollTop = top;
}

async function pmcSalvar_(fin) {
  if (PMC.busy || !PMC.dados) return;
  var man = (document.getElementById('pmc-man') || {}).value;
  var e = pmcMontarEnvio_(PMC.dados, PMC.sel, man, fin, PMC.fotos.length);
  if (e.erro) { pmToast_(e.erro, 'er', 6000); return; }
  PMC.busy = true;
  try {
    if (!(await pmcSubirFotos_(PMC.dados))) return;
    e = pmcMontarEnvio_(PMC.dados, PMC.sel, man, fin, PMC.fotos.length);
    if (e.erro) { pmToast_(e.erro, 'er', 6000); return; }
    if (fin) {
      var ini = (document.getElementById('pmc-ini') || {}).value || PMC.ini || '', fim = (document.getElementById('pmc-fim') || {}).value || pmcAgora_();
      e.body.ini = ini; e.body.fim = fim;
      if (ini && fim < ini) { if (!confirm('A hora de fim é menor que a de início. O serviço virou a meia-noite?')) return; e.body.viradaMeiaNoite = true; }
    }
    e.body.fotos = PMC.fotos.map(function (f) { return f.url; });
    var r = await apiPost(e.body, true);
    if (!r) { pmToast_('Sem conexão com o servidor. Nada foi gravado.', 'er', 7000); return; }
    if (!r.ok) { pmToast_(r.error || r.code || 'Erro ao gravar.', 'er', 8000); return; }
    if (fin && r.os && r.os.ok) pmToast_('Plano finalizado. O.S. ' + (r.os.os || r.os.numero) + ' registrada.', 'ok', 6000);
    else if (fin && r.os && !r.os.ok) pmToast_('Checklist finalizado, mas a O.S. não foi concluída: ' + (r.os.error || 'erro') + '. Abra o plano e finalize de novo.', 'war', 10000);
    else pmToast_(fin ? 'Plano finalizado.' : 'Itens salvos.', 'ok');
    try { if (typeof apiLoadAll === 'function') await apiLoadAll(true, true); } catch (x) {}
    if (typeof renderPlan === 'function') renderPlan();
    if (typeof updStats === 'function') updStats();
    var chave = PMC.dados.chave;
    if (typeof pmPrev !== 'undefined') { pmPrev = null; pmPrevTs = 0; }
    PMC.busy = false;
    if (fin) { pmFechar_('pmc-modal'); if (typeof carregarPrevPM_ === 'function') carregarPrevPM_(); }
    else { pmcAbrir_(chave); if (typeof carregarPrevPM_ === 'function') carregarPrevPM_(); }
  } finally { PMC.busy = false; }
}
