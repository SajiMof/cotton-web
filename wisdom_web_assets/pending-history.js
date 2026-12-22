'use strict';

let recordedEntries = [];
let resolvedAbilities = [];
let battleActions = {};
let grActions = {};
let zoneActions = {};
let manualActions = {};
let normalBattleSnapshot = null;
let recordingState = state;
let entrySequence = 0;
let historyRevision = 0;
const sessionKey = 'wisdom.pending-form.v1';
const handCountChecks = document.createElement('div');
handCountChecks.id = 'hand-count-checks';
handCountChecks.setAttribute('aria-live','polite');
$('board').after(handCountChecks);
function handCountConflicts() {
  return Object.entries(state.initialHandCounts || {}).map(([player,total])=>({
    player,total,registered:(state.board[player]?.['手札'] || []).length
  })).filter(item=>item.registered>item.total);
}
function renderHandCountChecks() {
  const conflicts = handCountConflicts();
  handCountChecks.replaceChildren();
  for (const {player,total,registered} of conflicts) {
    const box = document.createElement('fieldset');
    box.append(element('legend',player+'の手札総枚数を確認'),
      element('p','確認済みの総枚数は'+total+'枚、登録済みの手札は'+registered+'枚です。'));
    if (resolvedAbilities.length || Object.keys(zoneActions).length || Object.keys(grActions).length) {
      box.append(element('p','解決履歴があるため、登録済みの手札を見直すか、登場記録を消去してから総枚数を訂正してください。'));
    } else {
      const count = element('input');
      count.type='number';count.min=String(registered);count.step='1';count.required=true;
      const saved = btn('総枚数を訂正',()=>{
        if(!count.reportValidity())return;
        state.initialHandCounts[player]=count.valueAsNumber;
        refresh();
      });
      box.append(field(player+'の訂正後の手札総枚数',count),saved,btn('総枚数を不明に戻す',()=>{
        delete state.initialHandCounts[player];
        refresh();
      }));
    }
    handCountChecks.append(box);
  }
}
function savePendingSession() {
  if (recordingState !== state) return;
  try {
    sessionStorage.setItem(sessionKey, JSON.stringify({
      state, serial, entrySequence, recordedEntries, resolvedAbilities,
      battleActions, grActions, zoneActions, manualActions, normalBattleSnapshot
    }));
  } catch {
    $('pending-history-status').textContent = 'このタブに入力履歴を保存できませんでした。';
  }
}
function updateRecordedEntries() {
  $('pending-history-status').textContent = recordedEntries.length + '件の登場を記録';
  renderInitialCounts();
  renderHandCountChecks();
}
function renderInitialCounts() {
  const box = $('initial-zone-counts');
  box.replaceChildren();
  const locked = resolvedAbilities.length || Object.keys(grActions).length || Object.keys(zoneActions).length;
  for (const player of ['自分', '相手']) {
    for (const zone of ['山札', '超GR']) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'number';
      input.min = 0;
      input.step = 1;
      input.placeholder = '不明';
      input.value = state.initialZoneCounts?.[player]?.[zone] ?? '';
      input.disabled = !!locked;
      input.oninput = () => {
        input.setCustomValidity('');
        if (input.validity.badInput || (input.value !== '' && !input.validity.valid)) {
          input.setCustomValidity('0以上の整数を入力してください。');
        }
        const values = ((state.initialZoneCounts ??= {})[player] ??= {});
        if (input.value === '' || !input.validity.valid) delete values[zone];
        else values[zone] = input.valueAsNumber;
        savePendingSession();
      };
      label.append(player + 'の開始時の' + zone + '枚数', input);
      box.append(label);
    }
    box.append(selectField(player + 'の山札切れによる敗北を防ぐ効果',
      [['','未確認'],['no','なし'],['yes','あり']],
      ({true:'yes',false:'no'})[state.initialDeckLossPrevention?.[player]] || '',
      value=>{
        state.initialDeckLossPrevention ??= {};
        if (value) state.initialDeckLossPrevention[player] = value === 'yes';
        else delete state.initialDeckLossPrevention[player];
        historyRevision += 1;
        savePendingSession();
      }));
  }
}
function resetRecordedEntries() {
  historyRevision += 1;
  recordedEntries = [];
  resolvedAbilities = [];
  battleActions = {};
  grActions = {};
  zoneActions = {};
  manualActions = {};
  normalBattleSnapshot = null;
  entrySequence = 0;
  $('resolve-actions').replaceChildren();
  recordingState = state;
  updateRecordedEntries();
  savePendingSession();
}
$('clear-entry-history').onclick = resetRecordedEntries;
$('load').addEventListener('click', () => {
  if (recordingState !== state) resetRecordedEntries();
});
function recordedPayload(payload) {
  if (payload.event.type !== 'enter' && !payload.event.manaArrival && !payload.event.spellDeparture &&
      !isNormalAttackBattle(payload.event)) return payload;
  payload.priorEntries = recordedEntries;
  payload.resolvedAbilities = resolvedAbilities;
  payload.battleActions = battleActions;
  payload.grActions = grActions;
  payload.zoneActions = zoneActions;
  payload.manualActions = manualActions;
  payload.initialZoneCounts = state.initialZoneCounts || {};
  payload.initialDeckLossPrevention = state.initialDeckLossPrevention || {};
  payload.initialHandCounts = state.initialHandCounts || {};
  payload.event.occurrenceId = 'entry-' + (entrySequence + 1);
  return payload;
}
$('record-entry').onclick = () => {
  if (resolvedAbilities.length || Object.keys(grActions).length || Object.keys(zoneActions).length) {
    $('pending-history-status').textContent = '次の効果を記録する場合は、登場記録を消去してください。';
    return;
  }
  const snapshot = recordedPayload(JSON.parse($('json').textContent));
  const event = snapshot.event;
  if (event.type !== 'enter' || !event.player || !event.card || event.sourceResolved !== false) {
    $('pending-history-status').textContent = '出たカードとプレイヤーを入力し、元の効果を「処理中」にしてください。';
    return;
  }
  recordedEntries.push({event, board: snapshot.board});
  entrySequence += 1;
  state.event.enteredCard = null;
  renderEvent();
  refresh();
  $('judge-answer').textContent = '';
  updateRecordedEntries();
};
updateRecordedEntries();
const refreshForm = refresh;
refresh = function () {
  refreshForm();
  renderHandCountChecks();
  savePendingSession();
};
try {
  const saved = JSON.parse(sessionStorage.getItem(sessionKey));
  if (saved && saved.state && Number.isSafeInteger(saved.serial) &&
      Number.isSafeInteger(saved.entrySequence) && Array.isArray(saved.recordedEntries) &&
      Array.isArray(saved.resolvedAbilities) && [saved.battleActions, saved.grActions, saved.zoneActions,
        saved.manualActions].every(actions => actions && typeof actions === 'object' && !Array.isArray(actions))) {
    const original = state;
    state = saved.state;
    try {
      renderAll();
    } catch (error) {
      state = original;
      renderAll();
      throw error;
    }
    recordingState = state;
    serial = saved.serial;
    entrySequence = saved.entrySequence;
    recordedEntries = saved.recordedEntries;
    resolvedAbilities = saved.resolvedAbilities;
    battleActions = saved.battleActions;
    grActions = saved.grActions;
    zoneActions = saved.zoneActions;
    manualActions = saved.manualActions;
    normalBattleSnapshot = saved.normalBattleSnapshot ?? null;
    updateRecordedEntries();
    $('judge-answer').textContent = '入力と解決履歴を復元しました。「裁定を確認」で続きから再開できます。';
  }
} catch {
  $('pending-history-status').textContent = '保存された入力履歴を復元できませんでした。';
}
