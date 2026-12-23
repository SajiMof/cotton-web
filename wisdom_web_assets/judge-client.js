'use strict';

const submit = $('judge');
const answer = $('judge-answer');
const resolutionActions = $('resolve-actions');
const askUrl = window.cottonApiUrl ?? submit.dataset.askUrl;
if (!askUrl) {
  submit.disabled = true;
  answer.textContent = '裁定APIの接続先を設定すると、裁定を確認できます。';
}

function appendCitations(citations) {
  if (!citations.length) return;
  answer.append('\n\n根拠');
  for (const citation of citations) {
    const label = citation.kind === 'rule' ? '総合ルール ' + citation.number : 'FAQ ' + citation.id;
    answer.append('\n' + label);
    if (citation.url) {
      const url = new URL(citation.url, location.href);
      if (url.origin === 'https://dm.takaratomy.co.jp') {
        const link = document.createElement('a');
        link.href = url.href;
        link.textContent = citation.kind === 'rule' ? '公式PDF' : '公式FAQ';
        answer.append('（', link, '）');
      }
    }
    if (citation.text || citation.question) answer.append('\n' + (citation.text || citation.question));
  }
}

function legacyCitations(data) {
  const text = data.ruling.text;
  const numbers = new Set(data.rule_numbers ?? []);
  const faqIds = new Set();
  for (const [, line] of text.matchAll(/^\s*(?:\*\*)?根拠(?:\*\*)?\s*[:：](.*)$/gm)) {
    for (const [number] of line.matchAll(/(?<![\d.])\d{3}\.\d+[a-z]?(?![\da-z])/g)) numbers.add(number);
    for (const [, id] of line.matchAll(/(?:FAQ(?:\s*ID)?\s*[:：]?\s*[「『]?|\/rule\/qa\/)(\d{4,})/gi)) faqIds.add(id);
  }
  return [
    ...data.evidence['条項候補'].filter(doc => numbers.has(doc.number)).map(doc => ({
      kind: 'rule', number: doc.number, text: doc.text.replace(/^\*原文PDF \d+ページ\*\s*/, '')
    })),
    ...data.evidence['FAQ候補'].filter(doc => faqIds.has(doc.id)).map(doc => ({...doc, kind: 'faq'}))
  ];
}

async function postRuling(payload, signal) {
  return fetch(askUrl, {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload), signal
  });
}

async function waitForRuling(jobId, isCurrent) {
  const deadline = Date.now() + 360_000;
  let failedChecks = 0;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 2000));
    if (!isCurrent()) return null;
    let response;
    try {
      response = await postRuling({rulingJobId: jobId}, AbortSignal.timeout(15000));
    } catch (error) {
      if (++failedChecks >= 3) throw Error('裁定APIと通信できません。接続を確認してください。');
      continue;
    }
    failedChecks = 0;
    if (response.status !== 202) return response;
  }
  throw Error('裁定の完了を確認できませんでした。時間をおいて再度お試しください。');
}

async function requestRuling(resolution, battleAction, grSummon, zoneAction, manualAction, discardDraft) {
  if (submit.disabled || !askUrl) return;
  if (state.gameResult) {
    finishGame(state.gameResult);
    return;
  }
  if (typeof handCountConflicts === 'function' && handCountConflicts().length) {
    $('hand-count-checks').scrollIntoView({block:'nearest'});
    answer.textContent = '先に盤面の手札総枚数を確認してください。';
    return;
  }
  const invalidCount = $('initial-zone-counts')?.querySelector('input:invalid');
  if (invalidCount) {
    invalidCount.reportValidity();
    return;
  }
  const requestState = state;
  const revision = typeof historyRevision === 'number' ? historyRevision : null;
  const isCurrent = () => state === requestState && (revision === null || revision === historyRevision);
  const formSnapshot = $('json').textContent;
  let payload = JSON.parse(formSnapshot);
  const attackBattle = isNormalAttackBattle(payload.event);
  if (typeof normalBattleSnapshot !== 'undefined' && normalBattleSnapshot && normalBattleSnapshot !== formSnapshot) {
    answer.textContent = 'バトル結果からの解決履歴があります。入力を戻すか、登場記録を消去してから裁定を確認してください。';
    resolutionActions.replaceChildren();
    return;
  }
  if (typeof recordedPayload === 'function') payload = recordedPayload(payload);
  if (resolution) payload.resolveAbility = resolution;
  if (battleAction) payload.battleAction = battleAction;
  if (grSummon) payload.grSummon = grSummon;
  if (zoneAction) payload.zoneAction = zoneAction;
  if (manualAction) payload.manualAction = manualAction;
  answer.textContent = '';
  if (payload.missingFields.length) {
    (showRequiredInputs(missingInputKeys) || $('warnings')).scrollIntoView({block:'nearest'});
    answer.textContent = '追加入力してください：' + payload.missingFields.join('、');
    return;
  }
  showRequiredInputs([]);
  submit.disabled = true;
  answer.textContent = '根拠を検索して回答を生成しています…';
  try {
    let response = await postRuling({...payload, asyncRuling: true});
    if (response.status === 202) {
      const {jobId} = await response.json();
      if (typeof jobId !== 'string' || !jobId) throw Error('裁定の受付番号を取得できませんでした。');
      response = await waitForRuling(jobId, isCurrent);
    }
    if (!response || !isCurrent()) return;
    if (!response.headers.get('Content-Type')?.includes('application/json')) {
      throw Error(`裁定APIから有効な応答を取得できませんでした（HTTP ${response.status}）。`);
    }
    const data = await response.json();
    if (!isCurrent()) return;
    if (!response.ok) throw Error(data.error);
    if (data.jobError) throw Error(data.jobError);
    const pending = data.pending_abilities?.length
      ? '\n\n抽出した待機能力' + data.pending_abilities.map(
          item => '\n' + item.player + '：《' + item.name + '》［個体 ' + item.sourceEntryId + '］ ' + item.text +
            (item.manualRequired ? '［手動確認が必要］' : '')
        ).join('')
      : '';
    if (data.status === 'waiting') {
      resolutionActions.replaceChildren();
      if ($('json').textContent === formSnapshot) showRequiredInputs(data.missing_fields || []);
      answer.textContent = data.text + pending + (data.missing.length ? '\n' + data.missing.join('、') : '');
      return;
    }
    if (data.status === 'clarify') {
      resolutionActions.replaceChildren();
      if(data.shield_saver_options&&$('json').textContent===formSnapshot){
        state.event.shieldSaverOptions=data.shield_saver_options;
        renderEvent();
        refresh();
      }
      answer.textContent = '追加入力してください：' + data.missing.join('、') + pending;
      if ($('json').textContent === formSnapshot) {
        showRequiredInputs(data.missing_fields || [])?.scrollIntoView({block:'nearest'});
      }
      for (const option of data.replacement_choices || []) {
        const button = document.createElement('button');
        button.textContent = option.label;
        button.onclick = () => {
          if ($('json').textContent !== formSnapshot) {
            answer.textContent = 'フォームが変わりました。裁定を確認して置換候補を更新してください。';
            resolutionActions.replaceChildren();
            return;
          }
          if (data.replacement_target) {
            setEvent('massReplacementChoices', {...state.event.massReplacementChoices,
              [data.replacement_target]:option.id});
          } else setEvent('replacementChoice', option.id);
          requestRuling();
        };
        resolutionActions.append(button);
      }
      return;
    }
    if (data.status === 'hold') {
      if (payload.event.type === 'guided_multiple' || payload.event.type === 'basic') resolutionActions.replaceChildren();
      answer.textContent = data.text + '\n' + data.issues.join('、') + pending;
      if (data.battle_replacement && ((resolution && battleAction) || attackBattle)) {
        resolutionActions.replaceChildren();
        const selection = data.battle_replacement;
        for (const option of selection.choices) {
          resolutionActions.append(btn(option.label, () => {
            if ($('json').textContent !== formSnapshot || (revision !== null && historyRevision !== revision)) {
              answer.textContent = 'フォームが変わりました。裁定を確認して置換候補を更新してください。';
              resolutionActions.replaceChildren();
              return;
            }
            if (resolution && battleAction) {
              requestRuling(resolution, {...battleAction, replacementChoices: {
                ...battleAction.replacementChoices, [selection.target]:option.id
              }});
            } else {
              setEvent('battleReplacements', {...state.event.battleReplacements,[selection.target]:option.id});
              requestRuling();
            }
          }));
        }
        resolutionActions.append(btn('バトルの入力に戻る', () => {
          if (attackBattle && !resolution) setEvent('battleReplacements',{});
          requestRuling();
        }));
      }
      return;
    }
    resolutionActions.replaceChildren();
    if (typeof recordedPayload === 'function' && data.resolved_abilities) {
      resolvedAbilities = data.resolved_abilities;
      battleActions = data.battle_actions || {};
      grActions = data.gr_actions || {};
      zoneActions = data.zone_actions || {};
      manualActions = data.manual_actions || {};
      if (attackBattle && (resolvedAbilities.length || Object.keys(grActions).length || Object.keys(zoneActions).length)) {
        normalBattleSnapshot = formSnapshot;
      }
      renderInitialCounts();
      savePendingSession();
    }
    if (payload.event.type === 'guided_multiple') {
      const recordGuided = (key, value) => {
        if ($('json').textContent !== formSnapshot) {
          answer.textContent = 'フォームが変わりました。裁定を再確認してください。';
          resolutionActions.replaceChildren();
          return;
        }
        setEvent(key, value);
        renderEvent();
        requestRuling();
      };
      const completed = state.event.shieldCompleted || [];
      const breaks = state.event.shieldBreaks || [];
      for (const item of data.shield_choices || []) {
        resolutionActions.append(btn(item.label + 'の解決を記録',
          () => recordGuided('shieldCompleted', [...completed, item.id])));
        if(item.summon)addShieldSummon(item, formSnapshot, revision);
        if(item.spell||item.strike)addShieldExecutionControls(item, formSnapshot, revision);
        if (item.canBreak) {
          resolutionActions.append(btn(item.label + 'の処理中に追加ブレイク',
            () => recordGuided('shieldBreaks', [...breaks, {at:completed.length,source:item.id,rows:[]}])));
        }
      }
      if (data.shield_finish) {
        resolutionActions.append(btn('追加ブレイクの宣言と元の能力の解決完了を記録',
          () => recordGuided('shieldCompleted', [...completed, data.shield_finish])));
      }
      if(['declared','blocked','unblocked'].includes(state.attack?.stage)&&data.shield_choices?.length===0&&!data.shield_finish){
        resolutionActions.append(btn('記録中の攻撃へ戻る',()=>{
          if(!turnChangeCurrent(formSnapshot,revision))return;
          resumeAttack();
          requestRuling();
        }));
      }
      if(state.attack?.stage==='result'&&data.shield_choices?.length===0&&!data.shield_finish){
        resolutionActions.append(btn('攻撃終了の処理へ',()=>enterAttackEnd(formSnapshot,revision)));
      }
      for (const item of data.draw_choices || []) {
        resolutionActions.append(btn(item.label,
          () => recordGuided('drawHistory', [...(state.event.drawHistory || []), item.id])));
      }
    }
    for (const item of data.pending_abilities || []) {
      const grStep = data.gr_choices?.[item.abilityId];
      if (grStep) {
        const remaining = data.zone_counts?.[item.player]?.['超GR'];
        const button = document.createElement('button');
        button.textContent = grStep + '回目のGR召喚を入力';
        button.onclick = () => choose(grStep + '回目に超GRの上から出たカード', result => {
          if (result.card[2] !== 'GRクリーチャー') {
            answer.textContent += '\nGRクリーチャーを選択してください。';
            return;
          }
          requestRuling(item.abilityId, null, {step: grStep, name: result.card[0]});
        });
        const empty = document.createElement('button');
        empty.textContent = '超GRにカードがない';
        empty.onclick = () => requestRuling(item.abilityId, null, {step: grStep, empty: true});
        button.disabled = remaining === 0;
        empty.disabled = remaining > 0;
        resolutionActions.append(button, empty);
        continue;
      }
      const zone = data.zone_choices?.[item.abilityId];
      if (data.resolve_choices?.includes(item.abilityId) || zone?.awaitingDiscard || zone?.awaitingDraw) {
        if (Object.hasOwn(data.zone_choices || {}, item.abilityId)) {
          const draft = discardDraft?.abilityId===item.abilityId ? discardDraft : undefined;
          if (zone.discardCount) addDiscardTwoControls(item, zone, draft);
          else if (zone.manaPlacement) addManaPlacementControls(item, zone);
          else if (zone.recoverCount) addRecoverSpellsControls(item, zone);
          else if (zone.discardBeforeDraw || zone.awaitingDraw) addDiscardDrawControls(item, zone, draft);
          else addDrawDiscardControls(item, zone, draft);
          continue;
        }
        if (Object.hasOwn(data.battle_choices || {}, item.abilityId)) {
          addBattleControls(item, data.battle_choices[item.abilityId]);
          continue;
        }
        if (item.slayerTarget) {
          resolutionActions.append(btn('《'+item.name+'》のスレイヤーを解決',()=>requestRuling(item.abilityId)));
          continue;
        }
        const manual = data.manual_choices?.[item.abilityId];
        if (manual?.graveCast) {
          addManualControls(item, manual);
          continue;
        }
        const control = document.createElement('button');
        control.textContent = '《' + item.name + '》［個体 ' + item.sourceEntryId + '］の能力を解決済みにする';
        control.onclick = () => {
          if (!manual?.cards.length) return requestRuling(item.abilityId);
          resolutionActions.replaceChildren();
          addManualControls(item, manual);
        };
        resolutionActions.append(control);
      }
    }
    const battleNames = new Map((data.battle_board || []).map(card => [card.id, card.name]));
    const battles = data.battle_log?.length ? '\n\nバトル結果\n' +
      data.battle_log.map(battle => battleNames.get(battle.source) + ' vs ' + battleNames.get(battle.target) +
        '：破壊されたクリーチャー ' + (battle.destroyed.map(id => battleNames.get(id)).join('、') || 'なし') +
        (battle.ex_life || []).map(move => '\n《' + battleNames.get(move.creatureId) +
          '》はEXライフで残り、《' + move.name + '》［個体 ' + move.id + '］を墓地に置きました。').join('') +
        (battle.omega_returns || []).map(move => '\n《' + move.name +
          '》はエターナル・Ωで' + move.player + 'の手札に戻りました。').join('') +
        (battle.mana_moves || []).map(move => manaPlacementLine(move) + ' 《' + move.replacement_source + '》を適用。').join('') +
        (battle.substitutions || []).map(move => '\n《' + move.name + '》［個体 ' + move.id +
          '］を《' + battleNames.get(move.protected_id) + '》の身代わりに破壊しました。').join('') +
        '（総合ルール ' + battle.rules.join('、') + '）').join('\n') +
      '\n移動後のゾーン\n' + data.battle_board.map(card => card.name + '：' + card.zone).join('\n') : '';
    const grLog = data.gr_log?.length ? '\n\nGR召喚の記録' +
      data.gr_log.map(entry => '\n' + entry.player + ' ' + entry.step + '回目：《' + entry.name + '》').join('') : '';
    const zoneLog = data.zone_log?.length ? '\n\n手札・墓地の変更' +
      data.zone_log.map(entry => '\n' + entry.player + '：' + (entry.discarded_cards
        ? entry.discarded_cards.length + '枚を捨てた' +
          (entry.hand_count == null ? '' : '（手札' + entry.hand_count + '枚）') +
          entry.discarded_cards.map(card => card.zone === 'マナゾーン' ? manaPlacementLine(card)
            : '《' + card.name + '》→' + card.zone + baikenReturnLine(card)).join('、') +
          (entry.drawn ? '、続けて《' + entry.drawn.name + '》を引いた' : '')
        : entry.mana_cards
          ? entry.mana_cards.length + '枚をバトルゾーンからマナゾーンへ' +
            entry.mana_cards.map(manaPlacementLine).join('')
        : entry.recovered_cards
          ? entry.recovered_cards.length + '枚を墓地から手札へ' +
            entry.recovered_cards.map(card => '《' + card.name + '》').join('')
        : entry.tap_draw
        ? '《' + entry.drawn.name + '》を引いた'
        : entry.drawn && !entry.discarded
        ? '《' + entry.drawn.name + '》を引いた。捨てるカードの入力待ち'
        : entry.drawn
        ? '《' + entry.drawn.name + '》を引き、《' + entry.discarded.name + '》を' + entry.discarded.zone + 'へ' +
          baikenReturnLine(entry.discarded)
        : 'カードを引かなかった')).join('') +
      '\n現在の手札・墓地（記録分）' + (data.zone_state || [])
        .filter(card => ['手札', '墓地'].includes(card.zone))
        .map(card => '\n' + card.player + 'の' + card.zone + '：《' + card.name + '》').join('') : '';
    const handCounts = Object.entries(data.hand_counts || {})
      .map(([player, total]) => '\n' + player + 'の手札の総枚数：' + total + '枚').join('');
    const otherCounts = Object.entries(data.zone_counts || {}).flatMap(([player, zones]) =>
      Object.entries(zones).map(([zone, count]) => '\n' + player + 'の' + zone + '：' + count + '枚')).join('');
    const manualLog = data.manual_log?.length ? '\n\n能力の解決記録' +
      data.manual_log.map(item => '\n《' + item.name + '》' +
        (item.cast === true ? '：《' + item.spell + '》を墓地から唱えた' : item.cast === false ? '：唱えなかった' : '') +
        (item.note ? '\n'+item.note : '') +
        item.moves.map(move => '\n《' + move.name + '》 ' + (move.from_player ? move.from_player + 'の' : '') + move.from +
          ' → ' + (move.to_player ? move.to_player + 'の' : '') + move.to).join('')).join('') +
      '\n現在の状態（記録分）' + data.zone_state.map(card =>
        '\n' + card.player + 'の' + card.zone + '：《' + card.name + '》').join('') : '';
    const manaLog = data.mana_movements?.length ? '\n\nマナゾーンへの移動' +
      data.mana_movements.map(manaPlacementLine).join('') : '';
    const body = data.citations ? data.ruling.text : data.ruling.text
      .replace(/^\s*(?:\*\*)?根拠(?:\*\*)?\s*[:：].*$/gm, '')
      .replace(/https?:\/\/[A-Za-z0-9._~:/?#@!$&%+,;=*-]+/gi, '').trim();
    answer.textContent = body + pending + battles + grLog + zoneLog + manaLog + handCounts + otherCounts + manualLog;
    appendCitations(data.citations ?? legacyCitations(data));
    if (data.untap_change || data.turn_draw_change || data.turn_trigger_choices || data.step_change ||
        data.turn_end_change || data.turn_end_choices) addTurnControls(data, formSnapshot, revision);
    if (data.game_result || data.shield_break_change) addAttackOutcomeControls(data, formSnapshot, revision);
    if (data.attack_change || data.attack_choices) addAttackProgress(data, formSnapshot, revision);
    if (data.pre_break_choice) addPreBreakControls(data.pre_break_choice, formSnapshot, revision);
    if (data.seal_choices||data.seal_checked) addSealControls(data, formSnapshot, revision);
    if(data.ninja_change)addNinjaProgress(data.ninja_change,formSnapshot,revision);
    if(payload.event.breakStage==='done'&&state.attack?.stage==='result'){
      resolutionActions.append(btn('攻撃終了の処理へ',()=>enterAttackEnd(formSnapshot,revision)));
    }
    if (data.board_change || data.execution) addBoardChange(data, formSnapshot, revision);
    const zoneChanged = data.zone_log?.some(entry=>
      entry.drawn || entry.discarded_cards?.length || entry.recovered_cards?.length || entry.mana_cards?.length);
    const battleMovedCards = data.battle_log?.some(battle=>
      battle.ex_life?.length || battle.escape_moves?.length || battle.omega_returns?.length || battle.mana_moves?.length || battle.grave_moves?.length);
    const manualMovedCards = data.manual_log?.some(entry=>entry.moves.length);
    if (typeof resetRecordedEntries === 'function' && !data.pending_abilities?.length &&
        !data.resolution_progress && (zoneChanged || battleMovedCards || manualMovedCards)) {
      addPaymentContinuation(data, formSnapshot, revision, attackBattle);
    }else if(attackBattle&&state.attack?.stage==='result'&&data.battle_log?.length&&
             !data.pending_abilities?.length&&!data.resolution_progress){
      resolutionActions.append(btn('攻撃終了の処理へ',()=>enterAttackEnd(formSnapshot,revision)));
    }
  } catch (error) {
    if (isCurrent()) {
      const message = error instanceof TypeError ? '裁定APIと通信できません。接続を確認してください。' : error.message;
      answer.textContent = '回答の取得に失敗しました。' + message;
    }
  } finally {
    submit.disabled = false;
  }
}
