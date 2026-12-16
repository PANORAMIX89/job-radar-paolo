/**
 * Job Radar — Paolo Boroni (Google Apps Script Backend)
 *
 * Funzionalità:
 * - Compatibile sia con i nomi MAIUSCOLI (ANNUNCI, ARCHIVIATI, PROFILO_FILTRI)
 *   sia con i vecchi nomi (Annunci, Profilo_Filtri) per zero interruzioni.
 * - Quando un annuncio viene marcato "Archiviato" (dall'app o direttamente nel foglio),
 *   viene spostato automaticamente dalla scheda principale alla scheda ARCHIVIATI.
 * - Quando un annuncio archiviato viene "Ripristinato", torna nella scheda principale.
 * - Date sempre formattate in formato italiano GG/MM/AAAA (Europe/Rome).
 * - Menu personalizzato "🎯 Job Radar" per rinominare in 1 clic tutte le schede in MAIUSCOLO.
 */

const SHEET_MAIN_UPPER = 'ANNUNCI';
const SHEET_ARCHIVE_UPPER = 'ARCHIVIATI';
const SHEET_PROFILE_UPPER = 'PROFILO_FILTRI';
const TIMEZONE = 'Europe/Rome';
const HEADERS = [
  'ID', 'Data', 'Titolo', 'Azienda / Agenzia', 'Località',
  'Distanza / Modalità', 'RAL', 'Match', 'Stato', 'Link', 'Note', 'Fonte'
];

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🎯 Job Radar')
    .addItem('Rinomina schede in MAIUSCOLO (ANNUNCI / ARCHIVIATI / PROFILO_FILTRI)', 'renameSheetsToUppercase')
    .addItem('Sposta eventuali Archiviati in ARCHIVIATI', 'sweepArchivedRows')
    .addToUi();
}

function getSheetCI_(ss, targetUpper) {
  const sheets = ss.getSheets();
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].getName().toUpperCase() === targetUpper) {
      return sheets[i];
    }
  }
  return null;
}

function getMainSheet_(ss) {
  return getSheetCI_(ss, SHEET_MAIN_UPPER) || ss.getSheets()[0];
}

function getProfileSheet_(ss) {
  return getSheetCI_(ss, SHEET_PROFILE_UPPER);
}

function getOrCreateArchiveSheet_(ss) {
  let sh = getSheetCI_(ss, SHEET_ARCHIVE_UPPER);
  if (!sh) {
    sh = ss.insertSheet(SHEET_ARCHIVE_UPPER, 1);
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function getExpectedToken_(ss) {
  const sh = getProfileSheet_(ss);
  if (!sh) return '';
  const vals = sh.getDataRange().getValues();
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || '').trim() === 'API_TOKEN') {
      return String(vals[i][1] || '').trim();
    }
  }
  return '';
}

function formatDateIT_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, TIMEZONE, 'dd/MM/yyyy');
  }
  const s = String(val).trim();
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    return ('0' + dmy[1]).slice(-2) + '/' + ('0' + dmy[2]).slice(-2) + '/' + dmy[3];
  }
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return iso[3] + '/' + iso[2] + '/' + iso[1];
  }
  return s;
}

function todayIT_() {
  return Utilities.formatDate(new Date(), TIMEZONE, 'dd/MM/yyyy');
}

function rowToJob_(row, forcedStatus) {
  return {
    id: String(row[0] || '').trim(),
    data: formatDateIT_(row[1]),
    titolo: String(row[2] || '').trim(),
    azienda: String(row[3] || '').trim(),
    localita: String(row[4] || '').trim(),
    distanza: String(row[5] || '').trim(),
    ral: String(row[6] || '').trim(),
    match: String(row[7] || '').trim(),
    stato: forcedStatus || String(row[8] || 'Nuovo').trim(),
    link: String(row[9] || '').trim(),
    note: String(row[10] || '').trim(),
    fonte: String(row[11] || '').trim()
  };
}

function mergeNote_(existing, incoming) {
  const oldN = String(existing || '').trim();
  const newN = String(incoming || '').trim();
  if (!newN) return oldN;
  if (!oldN) return newN;
  if (oldN.indexOf(newN) !== -1) return oldN;
  return oldN + ' | ' + newN;
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function verifyToken_(ss, token) {
  const expected = getExpectedToken_(ss);
  if (!expected) return true;
  return String(token || '').trim() === expected;
}

function readJobsFromSheet_(sh, forcedStatus) {
  if (!sh) return [];
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  const rows = sh.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  const list = [];
  for (let i = 0; i < rows.length; i++) {
    if (!String(rows[i][0] || '').trim()) continue;
    list.push(rowToJob_(rows[i], forcedStatus));
  }
  return list;
}

function getNextJobId_(ss) {
  let maxNum = 0;
  [getMainSheet_(ss), getSheetCI_(ss, SHEET_ARCHIVE_UPPER)].forEach(function(sh) {
    if (!sh || sh.getLastRow() < 2) return;
    const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      const m = String(ids[i][0] || '').match(/JOB-(\d+)/i);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > maxNum) maxNum = n;
      }
    }
  });
  return 'JOB-' + ('000' + (maxNum + 1)).slice(-3);
}

function findJobRow_(sh, jobId) {
  if (!sh || sh.getLastRow() < 2) return -1;
  const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '').trim() === jobId) {
      return i + 2;
    }
  }
  return -1;
}

function moveRowBetweenSheets_(srcSheet, rowIndex, dstSheet, newStatus, newNote) {
  const rowValues = srcSheet.getRange(rowIndex, 1, 1, HEADERS.length).getValues()[0];
  rowValues[1] = formatDateIT_(rowValues[1]);
  rowValues[8] = newStatus;
  rowValues[10] = mergeNote_(rowValues[10], newNote);

  const dstRow = dstSheet.getLastRow() + 1;
  dstSheet.getRange(dstRow, 1, 1, HEADERS.length).setValues([rowValues]);
  dstSheet.getRange(dstRow, 2).setNumberFormat('dd/MM/yyyy');
  srcSheet.deleteRow(rowIndex);

  return rowToJob_(rowValues);
}

function doGet(e) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const params = (e && e.parameter) || {};
  if (!verifyToken_(ss, params.token)) {
    return jsonOut_({ ok: false, error: 'Token API non valido' });
  }

  const action = params.action || 'list';
  if (action === 'list') {
    const statusFilter = String(params.status || 'tutti').toLowerCase();
    const limit = parseInt(params.limit || '500', 10) || 500;

    const mainJobs = readJobsFromSheet_(getMainSheet_(ss), null);
    const archivedJobs = readJobsFromSheet_(getSheetCI_(ss, SHEET_ARCHIVE_UPPER), 'Archiviato');
    let all = mainJobs.concat(archivedJobs);

    if (statusFilter === 'attivi') {
      all = all.filter(function(j) { return j.stato !== 'Archiviato'; });
    } else if (statusFilter !== 'tutti') {
      all = all.filter(function(j) { return j.stato.toLowerCase() === statusFilter; });
    }

    // Più recenti / ID più alti in alto
    all.reverse();
    return jsonOut_({ ok: true, count: all.length, jobs: all.slice(0, limit) });
  }

  return jsonOut_({ ok: false, error: 'Azione GET non supportata: ' + action });
}

function doPost(e) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let body = {};
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return jsonOut_({ ok: false, error: 'JSON non valido' });
  }

  if (!verifyToken_(ss, body.token)) {
    return jsonOut_({ ok: false, error: 'Token API non valido' });
  }

  const action = body.action || '';
  const mainSheet = getMainSheet_(ss);
  const archiveSheet = getOrCreateArchiveSheet_(ss);

  if (action === 'update_status') {
    const jobId = String(body.id || '').trim();
    const newStatus = String(body.status || '').trim();
    const note = String(body.note || '').trim();
    if (!jobId || !newStatus) {
      return jsonOut_({ ok: false, error: 'Parametri id o status mancanti' });
    }

    const mainRow = findJobRow_(mainSheet, jobId);
    if (mainRow !== -1) {
      if (newStatus === 'Archiviato') {
        const moved = moveRowBetweenSheets_(mainSheet, mainRow, archiveSheet, 'Archiviato', note);
        return jsonOut_({ ok: true, movedTo: archiveSheet.getName(), job: moved });
      }
      const rowValues = mainSheet.getRange(mainRow, 1, 1, HEADERS.length).getValues()[0];
      rowValues[8] = newStatus;
      rowValues[10] = mergeNote_(rowValues[10], note);
      mainSheet.getRange(mainRow, 9).setValue(rowValues[8]);
      mainSheet.getRange(mainRow, 11).setValue(rowValues[10]);
      return jsonOut_({ ok: true, job: rowToJob_(rowValues) });
    }

    const archRow = findJobRow_(archiveSheet, jobId);
    if (archRow !== -1) {
      if (newStatus !== 'Archiviato') {
        const restored = moveRowBetweenSheets_(archiveSheet, archRow, mainSheet, newStatus, note);
        return jsonOut_({ ok: true, movedTo: mainSheet.getName(), job: restored });
      }
      const rowValues = archiveSheet.getRange(archRow, 1, 1, HEADERS.length).getValues()[0];
      rowValues[10] = mergeNote_(rowValues[10], note);
      archiveSheet.getRange(archRow, 11).setValue(rowValues[10]);
      return jsonOut_({ ok: true, job: rowToJob_(rowValues, 'Archiviato') });
    }

    return jsonOut_({ ok: false, error: 'Annuncio non trovato: ' + jobId });
  }

  if (action === 'add') {
    const j = body.job || {};
    const newId = getNextJobId_(ss);
    const row = [
      newId,
      todayIT_(),
      String(j.titolo || '').trim(),
      String(j.azienda || 'Non specificata').trim(),
      String(j.localita || '').trim(),
      String(j.distanza || '').trim(),
      String(j.ral || 'RAL non indicata').trim(),
      String(j.match || 'Alto').trim(),
      String(j.stato || 'Nuovo').trim(),
      String(j.link || '').trim(),
      String(j.note || '').trim(),
      String(j.fonte || 'Manuale').trim()
    ];
    const targetRow = mainSheet.getLastRow() + 1;
    mainSheet.getRange(targetRow, 1, 1, HEADERS.length).setValues([row]);
    mainSheet.getRange(targetRow, 2).setNumberFormat('dd/MM/yyyy');
    return jsonOut_({ ok: true, job: rowToJob_(row) });
  }

  return jsonOut_({ ok: false, error: 'Azione POST non supportata: ' + action });
}

/**
 * Trigger automatico: se cambi manualmente la colonna I (Stato) in "Archiviato"
 * dentro Google Fogli, la riga viene spostata subito nella scheda ARCHIVIATI.
 */
function onEdit(e) {
  if (!e || !e.range) return;
  const sh = e.range.getSheet();
  const row = e.range.getRow();
  const col = e.range.getColumn();
  if (row < 2 || col !== 9) return; // Solo colonna I (Stato), escludi intestazione

  const val = String(e.value || '').trim();
  const ss = e.source;
  const nameUpper = sh.getName().toUpperCase();

  if (nameUpper === SHEET_MAIN_UPPER && val === 'Archiviato') {
    const archiveSheet = getOrCreateArchiveSheet_(ss);
    moveRowBetweenSheets_(sh, row, archiveSheet, 'Archiviato', '');
  } else if (nameUpper === SHEET_ARCHIVE_UPPER && val && val !== 'Archiviato') {
    const mainSheet = getMainSheet_(ss);
    moveRowBetweenSheets_(sh, row, mainSheet, val, 'Ripristinato da Foglio');
  }
}

/**
 * Rinomina tutte le schede in MAIUSCOLO con underscore (regola Paolo).
 */
function renameSheetsToUppercase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.getSheets().forEach(function(sh) {
    const cleanName = sh.getName().trim().replace(/\s+/g, '_').toUpperCase();
    if (sh.getName() !== cleanName) {
      sh.setName(cleanName);
    }
  });
  getOrCreateArchiveSheet_(ss);
  SpreadsheetApp.getUi().alert('Fatto! Tutte le schede sono ora in MAIUSCOLO con underscore.');
}

/**
 * Sposta eventuali righe con Stato = Archiviato dalla scheda principale a ARCHIVIATI.
 */
function sweepArchivedRows() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const mainSheet = getMainSheet_(ss);
  const archiveSheet = getOrCreateArchiveSheet_(ss);
  const lastRow = mainSheet.getLastRow();
  if (lastRow < 2) return;

  const states = mainSheet.getRange(2, 9, lastRow - 1, 1).getValues();
  let moved = 0;
  for (let i = states.length - 1; i >= 0; i--) {
    if (String(states[i][0] || '').trim() === 'Archiviato') {
      moveRowBetweenSheets_(mainSheet, i + 2, archiveSheet, 'Archiviato', '');
      moved++;
    }
  }
  SpreadsheetApp.getUi().alert('Spostati ' + moved + ' annunci archiviati nella scheda ARCHIVIATI.');
}
