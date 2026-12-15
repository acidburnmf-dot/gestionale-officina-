// =========================================================
// STATO GLOBALE E UNITÀ DI MISURA
// =========================================================
const UNITA_MISURA = [
  "pezzi",
  "grammi",
  "kili",
  "litri",
  "centimetro",
  "metro",
  "minuti",
  "ore"
];

let db = {
  impostazioni: {
    intestazione: "LA TUA OFFICINA MECCANICA & FRIGO\nVia Esempio 12 - Brescia\nTel: 030 000000 - P.IVA: 00000000000",
    apiKey: "",
    syncUrl: ""
  },
  clienti: [],
  commesse: []
};

let commessaCorrenteId = null;
let righeCorrenti = [];
let modalitaScansione = ""; // 'targa' | 'km' | 'articolo' | 'bolla' | 'cliente'

// =========================================================
// INIZIALIZZAZIONE E SINCRONIZZAZIONE CLOUD (GOOGLE SHEETS)
// =========================================================
window.onload = async () => {
  caricaDBLocale();
  aggiornaHeaderAzienda();
  popolaSelectClienti();
  nuovaCommessaVuota();

  if (db.impostazioni.syncUrl) {
    aggiornaBadgeSync("⏳ Sync...");
    await sincronizzaDaCloud(false);
  }
};

window.addEventListener("afterprint", () => {
  pulisciStatoStampa();
});

function caricaDBLocale() {
  const salvato = localStorage.getItem("gestionale_officina_db");
  if (salvato) {
    try {
      const parsed = JSON.parse(salvato);
      db = {
        impostazioni: { ...db.impostazioni, ...(parsed.impostazioni || {}) },
        clienti: Array.isArray(parsed.clienti) ? parsed.clienti : [],
        commesse: Array.isArray(parsed.commesse) ? parsed.commesse.map(c => ({
          ...c,
          stato: c.stato === "chiusa" ? "chiusa" : "aperta"
        })) : []
      };
    } catch (e) {
      console.error("Errore lettura cache locale:", e);
    }
  }
}

function aggiornaBadgeSync(testo) {
  const badge = document.getElementById("badge-sync");
  if (badge) badge.textContent = testo;
}

async function salvaDB() {
  localStorage.setItem("gestionale_officina_db", JSON.stringify(db));

  if (db.impostazioni.syncUrl) {
    aggiornaBadgeSync("⏳ Invio...");
    try {
      const response = await fetch(db.impostazioni.syncUrl, {
        method: "POST",
        body: JSON.stringify({ action: "save", data: db })
      });
      if (response.ok) {
        aggiornaBadgeSync("🟢 Cloud OK");
      } else {
        aggiornaBadgeSync("🟠 Errore Sync");
      }
    } catch (err) {
      console.warn("Sincronizzazione cloud rimandata (offline):", err);
      aggiornaBadgeSync("🟠 Offline");
    }
  } else {
    aggiornaBadgeSync("⚪ Locale");
  }
}

async function sincronizzaDaCloud(mostraAvviso) {
  if (!db.impostazioni.syncUrl) {
    if (mostraAvviso) alert("⚠️ Inserisci prima l'URL di Google Sheets nelle Impostazioni (⚙️).");
    return;
  }
  aggiornaBadgeSync("⏳ Sync...");
  try {
    const res = await fetch(`${db.impostazioni.syncUrl}?action=load`);
    const json = await res.json();
    if (json.status === "ok" && json.data) {
      const urlCorrente = db.impostazioni.syncUrl;
      const apiKeyCorrente = db.impostazioni.apiKey;

      if (json.data.impostazioni) {
        db.impostazioni = { ...db.impostazioni, ...json.data.impostazioni };
      }
      db.impostazioni.syncUrl = urlCorrente;
      if (!db.impostazioni.apiKey && apiKeyCorrente) {
        db.impostazioni.apiKey = apiKeyCorrente;
      }
      if (Array.isArray(json.data.clienti)) db.clienti = json.data.clienti;
      if (Array.isArray(json.data.commesse)) {
        db.commesse = json.data.commesse.map(c => ({
          ...c,
          stato: c.stato === "chiusa" ? "chiusa" : "aperta"
        }));
      }

      localStorage.setItem("gestionale_officina_db", JSON.stringify(db));
      aggiornaHeaderAzienda();
      popolaSelectClienti();
      if (!commessaCorrenteId) {
        document.getElementById("comm-numero").value = generaProssimoNumeroCommessa();
      }
      filtraCommesse();
      renderListaClienti();
      aggiornaBadgeSync("🟢 Cloud OK");
      if (mostraAvviso) alert("✅ Dati sincronizzati con Google Sheets!");
    } else {
      aggiornaBadgeSync("🟠 Errore Sync");
    }
  } catch (err) {
    aggiornaBadgeSync("🟠 Offline");
    if (mostraAvviso) alert("❌ Impossibile contattare Google Sheets: " + err.message);
  }
}

function aggiornaHeaderAzienda() {
  document.getElementById("box-intestazione-azienda").textContent = db.impostazioni.intestazione;
}

// =========================================================
// NAVIGAZIONE TAB (ORDINE: CLIENTI, COMMESSA, STORICO)
// =========================================================
function mostraSezione(nome) {
  document.getElementById("sez-commessa").classList.add("hidden");
  document.getElementById("sez-archivio").classList.add("hidden");
  document.getElementById("sez-clienti").classList.add("hidden");

  document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));

  if (nome === "clienti") {
    document.getElementById("sez-clienti").classList.remove("hidden");
    document.querySelector('.tab-btn[data-sez="clienti"]').classList.add("active");
    renderListaClienti();
  } else if (nome === "commessa") {
    document.getElementById("sez-commessa").classList.remove("hidden");
    document.querySelector('.tab-btn[data-sez="commessa"]').classList.add("active");
  } else if (nome === "archivio") {
    document.getElementById("sez-archivio").classList.remove("hidden");
    document.querySelector('.tab-btn[data-sez="archivio"]').classList.add("active");
    filtraCommesse();
  }
}

// =========================================================
// STAMPA / PDF: NASCONDE CAMPI VUOTI E FORMATTA INDIRIZZO
// =========================================================
function preparaStampaCampi() {
  document.body.classList.add("printing");
  const mainEl = document.getElementById("sez-commessa");
  if (!mainEl) return;

  mainEl.querySelectorAll(".form-group").forEach(group => {
    group.classList.remove("print-empty");
    const ctrl = group.querySelector("input, textarea");
    const span = group.querySelector(".print-only-val");
    if (!ctrl || !span) return;

    const val = (ctrl.value || "").trim();
    if (!val) {
      span.textContent = "";
      group.classList.add("print-empty");
    } else {
      span.textContent = ctrl.id === "comm-targa" ? val.toUpperCase() : val;
    }
  });

  document.querySelectorAll("#tbody-righe tr").forEach(tr => {
    tr.classList.remove("print-empty-row");
    const cod = (tr.querySelector(".riga-cod")?.value || "").trim();
    const desc = (tr.querySelector(".riga-desc")?.value || "").trim();
    const qta = (tr.querySelector(".riga-qta")?.value || "").trim();
    if (!cod && !desc && (!qta || parseFloat(qta) === 0)) {
      tr.classList.add("print-empty-row");
    }
  });
}

function pulisciStatoStampa() {
  document.body.classList.remove("printing");
  document.querySelectorAll(".print-empty").forEach(el => el.classList.remove("print-empty"));
  document.querySelectorAll(".print-empty-row").forEach(el => el.classList.remove("print-empty-row"));
}

function preparaEStampa() {
  preparaStampaCampi();
  window.print();
  setTimeout(pulisciStatoStampa, 600);
}

// =========================================================
// STATO COMMESSA (APERTA / CHIUSA)
// =========================================================
function aggiornaStatoCommessaUI() {
  const sel = document.getElementById("comm-stato");
  const badgePrint = document.getElementById("print-stato-badge");
  const stato = sel ? sel.value : "aperta";
  if (badgePrint) {
    badgePrint.textContent = stato === "chiusa" ? "STATO: CHIUSA (LAVORI TERMINATI)" : "STATO: APERTA";
  }
}

async function chiudiCommessaCompletata() {
  const sel = document.getElementById("comm-stato");
  if (sel) sel.value = "chiusa";
  aggiornaStatoCommessaUI();
  await salvaCommessa("chiusa");
}

// =========================================================
// NUMERAZIONE PROGRESSIVA ANNUALE
// =========================================================
function generaProssimoNumeroCommessa() {
  const annoCorrente = new Date().getFullYear().toString();
  const commesseAnno = db.commesse.filter(c => c.numero && c.numero.startsWith(annoCorrente + "-"));

  let maxProg = 0;
  commesseAnno.forEach(c => {
    const parti = c.numero.split("-");
    const num = parseInt(parti[1], 10);
    if (!isNaN(num) && num > maxProg) maxProg = num;
  });

  const prossimo = String(maxProg + 1).padStart(3, "0");
  return `${annoCorrente}-${prossimo}`;
}

function nuovaCommessaVuota() {
  commessaCorrenteId = null;
  document.getElementById("comm-numero").value = generaProssimoNumeroCommessa();
  document.getElementById("comm-data").value = new Date().toISOString().split("T")[0];
  if (document.getElementById("comm-stato")) {
    document.getElementById("comm-stato").value = "aperta";
  }
  aggiornaStatoCommessaUI();

  document.getElementById("select-cliente-rapido").value = "";
  document.getElementById("comm-cliente-nome").value = "";
  document.getElementById("comm-cliente-tel").value = "";
  document.getElementById("comm-cliente-email").value = "";
  document.getElementById("comm-cliente-piva").value = "";
  document.getElementById("comm-cliente-cf").value = "";
  document.getElementById("comm-cliente-indirizzo").value = "";
  document.getElementById("comm-veicolo").value = "";
  document.getElementById("comm-gruppo-frigo").value = "";
  document.getElementById("comm-targa").value = "";
  if (document.getElementById("comm-km")) document.getElementById("comm-km").value = "";
  document.getElementById("comm-guasto").value = "";
  document.getElementById("comm-note").value = "";

  righeCorrenti = [];
  renderTabellaRighe();
}

// =========================================================
// GESTIONE RIGHE MATERIALI & MANODOPERA
// =========================================================
function renderTabellaRighe() {
  const tbody = document.getElementById("tbody-righe");
  tbody.innerHTML = "";

  righeCorrenti.forEach((riga, index) => {
    const unitaVal = UNITA_MISURA.includes(riga.unita) ? riga.unita : "pezzi";
    const optionsUnita = UNITA_MISURA.map(u =>
      `<option value="${u}" ${unitaVal === u ? "selected" : ""}>${u}</option>`
    ).join("");

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>
        <input type="text" class="riga-cod" value="${escapeHtml(riga.codice)}" onchange="aggiornaCampoRiga(${index}, 'codice', this.value)" placeholder="Cod.">
        <span class="print-only-val">${escapeHtml(riga.codice)}</span>
      </td>
      <td>
        <input type="text" class="riga-desc" value="${escapeHtml(riga.descrizione)}" onchange="aggiornaCampoRiga(${index}, 'descrizione', this.value)" placeholder="Descrizione">
        <span class="print-only-val">${escapeHtml(riga.descrizione)}</span>
      </td>
      <td>
        <input type="number" step="any" class="riga-qta" value="${riga.quantita}"
               onfocus="this.dataset.vecchioValore = this.value"
               onchange="richiediConfermaQuantita(${index}, this)">
        <span class="print-only-val">${escapeHtml(riga.quantita)}</span>
      </td>
      <td>
        <select class="hide-on-print" onchange="aggiornaCampoRiga(${index}, 'unita', this.value)">
          ${optionsUnita}
        </select>
        <span class="print-only-val">${escapeHtml(unitaVal)}</span>
      </td>
      <td class="no-print" style="text-align:center;">
        <button type="button" class="btn btn-danger" onclick="eliminaRiga(${index})">🗑️</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function aggiungiRigaVuota() {
  righeCorrenti.push({
    codice: "",
    descrizione: "",
    quantita: 1,
    unita: "pezzi"
  });
  renderTabellaRighe();
}

function aggiornaCampoRiga(index, campo, valore) {
  righeCorrenti[index][campo] = valore;
  if (campo === "unita") {
    renderTabellaRighe();
  }
}

function richiediConfermaQuantita(index, inputEl) {
  const vecchio = parseFloat(inputEl.dataset.vecchioValore || righeCorrenti[index].quantita);
  const nuovo = parseFloat(inputEl.value);

  if (isNaN(nuovo) || nuovo < 0) {
    inputEl.value = vecchio;
    return;
  }

  if (vecchio !== nuovo) {
    const conferma = confirm(`Confermi di voler modificare la quantità di "${righeCorrenti[index].descrizione || 'questo articolo'}" da ${vecchio} a ${nuovo}?`);
    if (conferma) {
      righeCorrenti[index].quantita = nuovo;
      inputEl.dataset.vecchioValore = nuovo;
    } else {
      inputEl.value = vecchio;
    }
  }
}

function eliminaRiga(index) {
  righeCorrenti.splice(index, 1);
  renderTabellaRighe();
}

function inserisciOSommaArticolo(nuovoArt) {
  const codNorm = (nuovoArt.codice || "").trim().toUpperCase();
  const descNorm = (nuovoArt.descrizione || "").trim().toLowerCase();
  const qtaRilevata = parseFloat(nuovoArt.quantita) || 1;
  const unitaRilevata = UNITA_MISURA.includes((nuovoArt.unita || "").toLowerCase())
    ? nuovoArt.unita.toLowerCase()
    : "pezzi";

  const esistenteIdx = righeCorrenti.findIndex(r =>
    (codNorm && r.codice.trim().toUpperCase() === codNorm) ||
    (!codNorm && descNorm && r.descrizione.trim().toLowerCase() === descNorm)
  );

  if (esistenteIdx !== -1) {
    const rigaEsistente = righeCorrenti[esistenteIdx];
    const somma = parseFloat(rigaEsistente.quantita) + qtaRilevata;
    const scelta = confirm(
      `L'articolo "${rigaEsistente.descrizione}" (${rigaEsistente.codice}) è GIÀ presente in commessa con quantità ${rigaEsistente.quantita} ${rigaEsistente.unita}.\n\n` +
      `Vuoi AGGIUNGERE ${qtaRilevata} (nuovo totale: ${somma})?`
    );
    if (scelta) {
      rigaEsistente.quantita = somma;
    }
  } else {
    let qtaFinale = qtaRilevata;
    if (!nuovoArt.quantitaEsplicita) {
      const inputQta = prompt(`Quantità per "${nuovoArt.descrizione}" (unità: ${unitaRilevata}):`, "1");
      if (inputQta !== null && !isNaN(parseFloat(inputQta))) {
        qtaFinale = parseFloat(inputQta);
      }
    }

    righeCorrenti.push({
      codice: nuovoArt.codice || "",
      descrizione: nuovoArt.descrizione || "",
      quantita: qtaFinale,
      unita: unitaRilevata
    });
  }
}

// =========================================================
// SALVATAGGIO & STORICO (PER CLIENTE, SOLO COMMESSE CHIUSE)
// =========================================================
async function salvaCommessa(statoForzato = null) {
  const nomeCliente = document.getElementById("comm-cliente-nome").value.trim();
  const targa = document.getElementById("comm-targa").value.trim().toUpperCase();

  if (!nomeCliente || !targa) {
    alert("Inserisci almeno il Nome Cliente e la Targa del mezzo.");
    return;
  }

  const statoSelect = document.getElementById("comm-stato");
  const stato = statoForzato || (statoSelect ? statoSelect.value : "aperta");
  if (statoSelect) statoSelect.value = stato;
  aggiornaStatoCommessaUI();

  const telCliente = document.getElementById("comm-cliente-tel").value.trim();
  const emailCliente = document.getElementById("comm-cliente-email").value.trim();
  const pivaCliente = document.getElementById("comm-cliente-piva").value.trim();
  const cfCliente = document.getElementById("comm-cliente-cf").value.trim();
  const indirizzoCliente = document.getElementById("comm-cliente-indirizzo").value.trim();
  const veicolo = document.getElementById("comm-veicolo").value.trim();
  const gruppoFrigo = document.getElementById("comm-gruppo-frigo").value.trim();
  const kmVal = document.getElementById("comm-km") ? document.getElementById("comm-km").value.trim() : "";

  aggiornaOInserisciCliente({
    nome: nomeCliente,
    telefono: telCliente,
    email: emailCliente,
    piva: pivaCliente,
    cf: cfCliente,
    indirizzo: indirizzoCliente
  });

  const datiCommessa = {
    id: commessaCorrenteId || Date.now().toString(),
    numero: document.getElementById("comm-numero").value.trim(),
    data: document.getElementById("comm-data").value,
    stato: stato, // 'aperta' | 'chiusa'
    clienteNome: nomeCliente,
    clienteTel: telCliente,
    clienteEmail: emailCliente,
    clientePiva: pivaCliente,
    clienteCf: cfCliente,
    clienteIndirizzo: indirizzoCliente,
    veicolo: veicolo,
    gruppoFrigo: gruppoFrigo,
    targa: targa,
    km: kmVal,
    guasto: document.getElementById("comm-guasto").value.trim(),
    note: document.getElementById("comm-note").value.trim(),
    righe: JSON.parse(JSON.stringify(righeCorrenti))
  };

  if (commessaCorrenteId) {
    const idx = db.commesse.findIndex(c => c.id === commessaCorrenteId);
    if (idx !== -1) db.commesse[idx] = datiCommessa;
  } else {
    db.commesse.unshift(datiCommessa);
    commessaCorrenteId = datiCommessa.id;
  }

  await salvaDB();
  popolaSelectClienti();
  filtraCommesse();
  renderListaClienti();

  if (stato === "chiusa") {
    alert(`✅ Commessa ${datiCommessa.numero} CHIUSA (lavori terminati) e salvata nello Storico!`);
  } else {
    alert(`✅ Commessa ${datiCommessa.numero} salvata come APERTA (visibile negli Interventi Aperti del cliente).`);
  }
}

function filtraCommesse() {
  const container = document.getElementById("lista-commesse");
  if (!container) return;
  const query = (document.getElementById("input-ricerca-commessa")?.value || "").trim().toLowerCase();
  container.innerHTML = "";

  // Mostra nello Storico SOLO le commesse chiuse (lavori terminati)
  const chiuse = db.commesse.filter(c => c.stato === "chiusa");

  // Raggruppa per cliente (case-insensitive) e filtra per query su cliente, targa o numero commessa
  const gruppiMap = new Map();
  chiuse.forEach(c => {
    const nome = (c.clienteNome || "Cliente senza nome").trim();
    const chiave = nome.toLowerCase();
    const matchIntervento =
      nome.toLowerCase().includes(query) ||
      (c.targa || "").toLowerCase().includes(query) ||
      (c.numero || "").toLowerCase().includes(query);

    if (!query || matchIntervento) {
      if (!gruppiMap.has(chiave)) {
        gruppiMap.set(chiave, { nomeCliente: nome, interventi: [] });
      }
      gruppiMap.get(chiave).interventi.push(c);
    }
  });

  const gruppi = [...gruppiMap.values()].sort((a, b) => a.nomeCliente.localeCompare(b.nomeCliente, "it"));

  if (gruppi.length === 0) {
    container.innerHTML = `<p class="hint">Nessuna commessa chiusa trovata nello storico.</p>`;
    return;
  }

  gruppi.forEach(gruppo => {
    const div = document.createElement("div");
    div.className = "group-card";
    const itemsHtml = gruppo.interventi.map(c => `
      <div class="sub-intervention">
        <div>
          <strong>${escapeHtml(c.numero)}</strong> — Targa: <strong>${escapeHtml(c.targa)}</strong> (${escapeHtml(c.data || "-")})
          <span class="status-pill status-chiusa">CHIUSA</span>
          <div class="list-item-sub">Veicolo: ${escapeHtml(c.veicolo || "-")} | Gruppo Frigo: ${escapeHtml(c.gruppoFrigo || "-")} | Km: ${escapeHtml(c.km || "-")}</div>
          <div class="list-item-sub">Guasto: ${escapeHtml(c.guasto || "Non specificato")} (${(c.righe || []).length} voci)</div>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-primary btn-small" onclick="apriCommessa('${c.id}')">✏️ Apri / Modifica</button>
          <button type="button" class="btn btn-danger" onclick="eliminaCommessa('${c.id}')">🗑️</button>
        </div>
      </div>
    `).join("");

    div.innerHTML = `
      <div class="group-header">
        <div>
          <strong>👤 ${escapeHtml(gruppo.nomeCliente)}</strong>
          <span class="hint" style="margin-left:6px;">(${gruppo.interventi.length} ${gruppo.interventi.length === 1 ? "intervento chiuso" : "interventi chiusi"})</span>
        </div>
      </div>
      <div class="group-items">${itemsHtml}</div>
    `;
    container.appendChild(div);
  });
}

function apriCommessa(id) {
  const c = db.commesse.find(x => x.id === id);
  if (!c) return;

  commessaCorrenteId = c.id;
  document.getElementById("comm-numero").value = c.numero;
  document.getElementById("comm-data").value = c.data;
  if (document.getElementById("comm-stato")) {
    document.getElementById("comm-stato").value = c.stato === "chiusa" ? "chiusa" : "aperta";
  }
  aggiornaStatoCommessaUI();

  document.getElementById("comm-cliente-nome").value = c.clienteNome || "";
  document.getElementById("comm-cliente-tel").value = c.clienteTel || c.clienteContatto || "";
  document.getElementById("comm-cliente-email").value = c.clienteEmail || "";
  document.getElementById("comm-cliente-piva").value = c.clientePiva || "";
  document.getElementById("comm-cliente-cf").value = c.clienteCf || "";
  document.getElementById("comm-cliente-indirizzo").value = c.clienteIndirizzo || c.clienteDati || "";
  document.getElementById("comm-veicolo").value = c.veicolo || "";
  document.getElementById("comm-gruppo-frigo").value = c.gruppoFrigo || "";
  document.getElementById("comm-targa").value = c.targa || "";
  if (document.getElementById("comm-km")) document.getElementById("comm-km").value = c.km || "";
  document.getElementById("comm-guasto").value = c.guasto;
  document.getElementById("comm-note").value = c.note;
  righeCorrenti = JSON.parse(JSON.stringify(c.righe || []));

  renderTabellaRighe();
  mostraSezione("commessa");
}

async function eliminaCommessa(id) {
  if (!confirm("Eliminare definitivamente questa commessa dallo storico?")) return;
  db.commesse = db.commesse.filter(c => c.id !== id);
  await salvaDB();
  filtraCommesse();
  renderListaClienti();
}

// =========================================================
// GESTIONE ANAGRAFICA CLIENTI & INTERVENTI APERTI
// =========================================================
function popolaSelectClienti() {
  const sel = document.getElementById("select-cliente-rapido");
  if (!sel) return;
  sel.innerHTML = `<option value="">-- Seleziona cliente salvato --</option>`;
  db.clienti.forEach(cli => {
    sel.innerHTML += `<option value="${cli.id}">${escapeHtml(cli.nome)}</option>`;
  });
}

function selezionaClienteEsistente(id) {
  const cli = db.clienti.find(c => c.id === id);
  if (!cli) return;
  document.getElementById("comm-cliente-nome").value = cli.nome || "";
  document.getElementById("comm-cliente-tel").value = cli.telefono || "";
  document.getElementById("comm-cliente-email").value = cli.email || "";
  document.getElementById("comm-cliente-piva").value = cli.piva || "";
  document.getElementById("comm-cliente-cf").value = cli.cf || "";
  document.getElementById("comm-cliente-indirizzo").value = cli.indirizzo || cli.dati || "";
}

async function salvaClienteManuale() {
  const nome = document.getElementById("cli-nome").value.trim();
  if (!nome) {
    alert("Inserisci almeno il Nome / Ragione Sociale del cliente.");
    return;
  }

  aggiornaOInserisciCliente({
    nome: nome,
    telefono: document.getElementById("cli-tel").value.trim(),
    email: document.getElementById("cli-email").value.trim(),
    piva: document.getElementById("cli-piva").value.trim(),
    cf: document.getElementById("cli-cf").value.trim(),
    indirizzo: document.getElementById("cli-indirizzo").value.trim()
  });

  document.getElementById("cli-nome").value = "";
  document.getElementById("cli-tel").value = "";
  document.getElementById("cli-email").value = "";
  document.getElementById("cli-piva").value = "";
  document.getElementById("cli-cf").value = "";
  document.getElementById("cli-indirizzo").value = "";

  await salvaDB();
  popolaSelectClienti();
  renderListaClienti();
  alert("✅ Cliente salvato in rubrica!");
}

function aggiornaOInserisciCliente(nuovoCli) {
  const idx = db.clienti.findIndex(c => c.nome.toLowerCase() === nuovoCli.nome.toLowerCase());
  if (idx !== -1) {
    db.clienti[idx] = { ...db.clienti[idx], ...nuovoCli };
  } else {
    db.clienti.push({ id: Date.now().toString(), ...nuovoCli });
  }
}

function renderListaClienti() {
  const container = document.getElementById("lista-clienti");
  if (!container) return;
  const query = (document.getElementById("input-ricerca-cliente")?.value || "").trim().toLowerCase();
  container.innerHTML = "";

  const filtrati = db.clienti.filter(c =>
    c.nome.toLowerCase().includes(query) ||
    (c.telefono && c.telefono.toLowerCase().includes(query))
  );

  if (filtrati.length === 0) {
    container.innerHTML = `<p class="hint">Nessun cliente in rubrica.</p>`;
    return;
  }

  filtrati.forEach(cli => {
    // Mostra per ogni cliente SOLO le commesse APERTE
    const interventiAperti = db.commesse.filter(
      comm => comm.clienteNome.toLowerCase() === cli.nome.toLowerCase() && comm.stato !== "chiusa"
    );

    const listaInterventiHtml = interventiAperti.length > 0
      ? interventiAperti.map(i => `• <b>${escapeHtml(i.numero)}</b> (${escapeHtml(i.data || "-")}) - Targa <b>${escapeHtml(i.targa)}</b> <span class="status-pill status-aperta">APERTA</span>: ${escapeHtml(i.guasto || "Intervento")} <a href="#" onclick="apriCommessa('${i.id}'); return false;">[Apri]</a>`).join("<br>")
      : "<i>Nessun intervento aperto</i>";

    const div = document.createElement("div");
    div.className = "list-item";
    div.style.flexDirection = "column";
    div.style.alignItems = "stretch";
    div.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
        <div>
          <strong>${escapeHtml(cli.nome)}</strong>
          <div class="list-item-sub">📞 ${escapeHtml(cli.telefono || "-")} | ✉️ ${escapeHtml(cli.email || "-")} | P.IVA: ${escapeHtml(cli.piva || "-")} | CF: ${escapeHtml(cli.cf || "-")} | 📍 ${escapeHtml(cli.indirizzo || cli.dati || "-")}</div>
        </div>
        <button type="button" class="btn btn-small" onclick="usaClienteInNuovaCommessa('${cli.id}')">+ Nuova Commessa</button>
      </div>
      <div style="margin-top:8px; padding-top:8px; border-top:1px dashed #cbd5e1; font-size:0.85rem;">
        <strong>Interventi Aperti (${interventiAperti.length}):</strong><br>
        ${listaInterventiHtml}
      </div>
    `;
    container.appendChild(div);
  });
}

function usaClienteInNuovaCommessa(id) {
  nuovaCommessaVuota();
  selezionaClienteEsistente(id);
  mostraSezione("commessa");
}

// =========================================================
// FOTOCAMERA / GALLERIA + LETTURA AI (GEMINI VISION)
// =========================================================
function avviaScansione(modalita, sorgente) {
  if (!db.impostazioni.apiKey) {
    alert("⚠️ Prima inserisci la tua API Key gratuita di Google Gemini nelle Impostazioni (⚙️ in alto a destra).");
    apriImpostazioni();
    return;
  }
  modalitaScansione = modalita;
  if (sorgente === "camera") {
    document.getElementById("input-camera").click();
  } else {
    document.getElementById("input-galleria").click();
  }
}

async function gestisciImmagineSelezionata(event) {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";

  const statusEl = document.getElementById("stato-ocr");
  statusEl.classList.remove("hidden");
  statusEl.textContent = "⏳ Compressione e lettura immagine con AI in corso...";

  try {
    const base64Data = await comprimiImmagineBase64(file, 1200);
    const risultato = await analizzaConGemini(base64Data, modalitaScansione);

    if (modalitaScansione === "targa") {
      if (risultato.targa) document.getElementById("comm-targa").value = risultato.targa.toUpperCase();
      if (risultato.veicolo && !document.getElementById("comm-veicolo").value) {
        document.getElementById("comm-veicolo").value = risultato.veicolo;
      }
      if (risultato.gruppo_frigo && !document.getElementById("comm-gruppo-frigo").value) {
        document.getElementById("comm-gruppo-frigo").value = risultato.gruppo_frigo;
      }
    }
    else if (modalitaScansione === "km") {
      if (risultato.km !== undefined && risultato.km !== null && risultato.km !== "") {
        const kmPulito = String(risultato.km).replace(/[^0-9]/g, "");
        if (kmPulito) document.getElementById("comm-km").value = kmPulito;
      }
    }
    else if (modalitaScansione === "articolo") {
      inserisciOSommaArticolo({
        codice: risultato.codice || "",
        descrizione: risultato.descrizione || "",
        quantita: risultato.quantita || 1,
        quantitaEsplicita: Boolean(risultato.quantitaEsplicita),
        unita: risultato.unita || "pezzi"
      });
      renderTabellaRighe();
    }
    else if (modalitaScansione === "bolla") {
      if (Array.isArray(risultato.articoli) && risultato.articoli.length > 0) {
        risultato.articoli.forEach(art => inserisciOSommaArticolo(art));
        renderTabellaRighe();
        alert(`✅ Letti ${risultato.articoli.length} articoli dalla bolla!`);
      } else {
        alert("Nessun articolo riconosciuto nella bolla.");
      }
    }
    else if (modalitaScansione === "cliente") {
      if (risultato.nome) document.getElementById("cli-nome").value = risultato.nome;
      if (risultato.telefono) document.getElementById("cli-tel").value = risultato.telefono;
      if (risultato.email) document.getElementById("cli-email").value = risultato.email;
      if (risultato.piva) document.getElementById("cli-piva").value = risultato.piva;
      if (risultato.cf) document.getElementById("cli-cf").value = risultato.cf;
      if (risultato.indirizzo) document.getElementById("cli-indirizzo").value = risultato.indirizzo;
      if (!risultato.indirizzo && risultato.dati) document.getElementById("cli-indirizzo").value = risultato.dati;
    }

  } catch (err) {
    console.error(err);
    alert("❌ Errore durante l'analisi dell'immagine: " + err.message);
  } finally {
    statusEl.classList.add("hidden");
  }
}

function comprimiImmagineBase64(file, maxWidth) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let w = img.width;
        let h = img.height;
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
        resolve(dataUrl.split(",")[1]);
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function analizzaConGemini(base64Image, tipo) {
  let prompt = "";
  if (tipo === "targa") {
    prompt = `Estrai la targa del veicolo, marca/modello del veicolo e eventuale gruppo frigorifero da questa foto. Rispondi SOLO in JSON valido: {"targa": "...", "veicolo": "...", "gruppo_frigo": "..."}`;
  } else if (tipo === "km") {
    prompt = `Leggi il contachilometri / odometro da questa foto del cruscotto o quadro strumenti. Estrai solo il valore numerico intero dei chilometri (senza spazi, punti o lettere). Rispondi SOLO in JSON valido: {"km": 123456}`;
  } else if (tipo === "articolo") {
    prompt = `Leggi l'etichetta o il ricambio in foto. Estrai codice articolo, descrizione chiara in italiano, eventuale quantità esplicita scritta e unità tra [pezzi, grammi, kili, litri, centimetro, metro, minuti, ore]. Rispondi SOLO in JSON valido: {"codice": "...", "descrizione": "...", "quantita": 1, "quantitaEsplicita": false, "unita": "pezzi"}`;
  } else if (tipo === "bolla") {
    prompt = `Leggi tutti gli articoli presenti in questa bolla/documento di trasporto. Per ogni riga estrai codice articolo, descrizione, quantità numerica (quantitaEsplicita: true se scritta sul documento, altrimenti false) e unità tra [pezzi, grammi, kili, litri, centimetro, metro, minuti, ore]. Rispondi SOLO in JSON valido: {"articoli": [{"codice": "...", "descrizione": "...", "quantita": 1, "quantitaEsplicita": true, "unita": "pezzi"}]}`;
  } else if (tipo === "cliente") {
    prompt = `Leggi i dati anagrafici da questo biglietto da visita o intestazione stampata. Rispondi SOLO in JSON valido: {"nome": "...", "telefono": "...", "email": "...", "piva": "...", "cf": "...", "indirizzo": "..."}`;
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${db.impostazioni.apiKey}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{
        parts: [
          { text: prompt },
          { inline_data: { mime_type: "image/jpeg", data: base64Image } }
        ]
      }],
      generationConfig: { responseMimeType: "application/json" }
    })
  });

  const rawText = await response.text();
  let data = null;
  try {
    data = JSON.parse(rawText);
  } catch (_) {
    // Risposta non in formato JSON
  }

  if (!response.ok) {
    const googleMsg = data && data.error && data.error.message
      ? `${data.error.message} (HTTP ${response.status})`
      : `Errore HTTP ${response.status}: ${rawText.slice(0, 300)}`;
    throw new Error(googleMsg);
  }

  const testoJson = data &&
    data.candidates &&
    data.candidates[0] &&
    data.candidates[0].content &&
    data.candidates[0].content.parts &&
    data.candidates[0].content.parts[0] &&
    data.candidates[0].content.parts[0].text;

  if (!testoJson) {
    throw new Error("Risposta ricevuta da Google senza testo valido.");
  }

  return JSON.parse(testoJson);
}

// =========================================================
// IMPOSTAZIONI & BACKUP JSON
// =========================================================
function apriImpostazioni() {
  document.getElementById("set-intestazione").value = db.impostazioni.intestazione || "";
  document.getElementById("set-apikey").value = db.impostazioni.apiKey || "";
  document.getElementById("set-syncurl").value = db.impostazioni.syncUrl || "";
  document.getElementById("modal-impostazioni").classList.remove("hidden");
}

function chiudiImpostazioni() {
  document.getElementById("modal-impostazioni").classList.add("hidden");
}

async function salvaImpostazioni() {
  db.impostazioni.intestazione = document.getElementById("set-intestazione").value.trim();
  db.impostazioni.apiKey = document.getElementById("set-apikey").value.trim();
  db.impostazioni.syncUrl = document.getElementById("set-syncurl").value.trim();
  await salvaDB();
  aggiornaHeaderAzienda();
  chiudiImpostazioni();
  alert("✅ Impostazioni salvate!");
}

function esportaBackup() {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `backup_officina_${new Date().toISOString().split("T")[0]}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function importaBackup(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async e => {
    try {
      const importato = JSON.parse(e.target.result);
      if (importato.commesse && importato.clienti) {
        db = { ...db, ...importato };
        await salvaDB();
        aggiornaHeaderAzienda();
        popolaSelectClienti();
        nuovaCommessaVuota();
        chiudiImpostazioni();
        alert("✅ Archivio ripristinato con successo!");
      }
    } catch {
      alert("❌ File di backup non valido.");
    }
  };
  reader.readAsText(file);
}

function escapeHtml(text) {
  if (!text) return "";
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
