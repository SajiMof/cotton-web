'use strict';

function addPaymentContinuation(data, snapshot, revision, attackBattle = false) {
  const button = document.createElement('button');
  button.textContent = attackBattle ? 'バトル結果を盤面に反映' : '解決結果を引き継いで支払いへ';
  button.onclick = () => {
    if ($('json').textContent !== snapshot || historyRevision !== revision) {
      answer.textContent = 'フォームが変わりました。裁定を確認してから引き継いでください。';
      button.remove();
      return;
    }
    const changes = data.zone_state.map(card=>({card,row:findEntry(card.id)}));
    if (changes.some(({card,row})=>!state.board[card.player]||!zones.includes(card.zone)||
      (!row&&!byName.has(card.name)))) {
      answer.textContent = '解決後の盤面を引き継ぐため、未登録のカードまたはゾーンを確認してください。';
      return;
    }
    for (const {card,row} of changes) {
      const item = row?.item || {id:++serial,card:byName.get(card.name)};
      if (!row || row.player!==card.player || row.zone!==card.zone) {
        if (row) {
          const old = state.board[row.player][row.zone];
          old.splice(old.indexOf(item),1);
        }
        delete item.faceUp;
        delete item.shieldGroup;
        delete item.shieldPending;
        delete item.shieldFortified;
        if (row?.zone === 'シールドゾーン') delete state.shieldCountsConfirmed?.[row.player];
        if (card.zone === 'シールドゾーン') delete state.shieldCountsConfirmed?.[card.player];
        delete item.tapped;
        delete item.gStrikeRestricted;
        delete item.ninjaReturn;
        delete item.pendingZone;
        delete item.evolutionBaseOf;
        delete item.stackPosition;
        delete item.stackConfirmed;
        (state.board[card.player][card.zone] ??= []).push(item);
      }
      if (card.zone !== 'バトルゾーン') delete item.exShieldId;
      else if (card.exShieldId === 'none') item.exShieldId = 'none';
      if (card.zone !== 'バトルゾーン') delete item.zRushActive;
      else if (card.zRushActive) item.zRushActive = true;
      if (typeof card.tapped==='boolean') item.tapped=card.tapped;
    }
    state.initialZoneCounts = data.zone_counts || {};
    state.initialHandCounts = {...data.hand_counts};
    state.event = attackBattle ? {type:'other'} : {type:'mana_payment',actor:state.turn==='不明'?null:state.turn};
    state.question = attackBattle ? '' : '選択したマナで支払えますか？';
    resetRecordedEntries();
    if(attackBattle&&state.attack){
      state.attack={...state.attack,stage:'ending',completed:[]};
      resumeAttack();
    }else renderAll();
    answer.textContent = attackBattle ? 'バトルと誘発能力の解決結果を盤面に反映しました。' :
      '解決後の状態を引き継ぎました。次の支払いに使うカードを選んでください。';
  };
  resolutionActions.append(button);
}
function manaPlacementLine(card) {
  const phase = card.tapped === true ? 'タップ' : card.tapped === false ? 'アンタップ' : '状態不明';
  return '\n  《' + card.name + '》 → ' + card.player +
    'のマナゾーン（' + phase + '）。' + (card.placement_reasons || []).join('');
}
function turnChangeCurrent(snapshot, revision){
  if ($('json').textContent === snapshot && (revision === null || historyRevision === revision)) return true;
  answer.textContent = 'フォームが変わりました。盤面を反映する前に裁定を確認してください。';
  resolutionActions.replaceChildren();
  return false;
}
function addTurnControls(data, snapshot, revision) {
  const end = data.turn_end_change;
  if(end)resolutionActions.append(btn({
    turn:'ターン終了時の待機能力を記録',opponent:'非ターン・プレイヤーの使用宣言へ',done:'ターン終了時の能力の処理を完了'
  }[end.phase],()=>{
    if(!turnChangeCurrent(snapshot,revision))return;
    const window=state.turnEndWindow??={rows:[],completed:[]};
    window.phase=end.phase;
    if(end.rows)window.rows=end.rows;
    if(end.phase==='opponent')window.opponentAt=window.completed.length;
    if(end.phase==='done')for(const {item} of entries())delete item.gStrikeRestricted;
    delete state.event.turnEndConfirmed;
    renderAll();
    if(end.phase==='done')requestRuling();
    else {resolutionActions.replaceChildren();answer.textContent='このタイミングの待機能力と使用宣言を確認してください。';}
  }));
  for(const choice of data.turn_end_choices||[])resolutionActions.append(btn(choice.label+' の解決を記録',()=>{
    if(!turnChangeCurrent(snapshot,revision))return;
    if(choice.ninja){
      const {id,owner}=choice.ninja, row=findEntry(id);
      if(row?.zone==='バトルゾーン'&&row.item.ninjaReturn){
        if(entries().some(entry=>entry.item.evolutionBaseOf===id)){
          answer.textContent='進化元を含むシノビの移動を個別に確認してください。';return;
        }
        if(!confirm('山札の下への移動を妨げる効果や置換がないことを確認してください。'))return;
        state.board[row.player]['バトルゾーン'].splice(state.board[row.player]['バトルゾーン'].indexOf(row.item),1);
        for(const key of ['ninjaReturn','ninjaReturnPlayer','tapped','gStrikeRestricted','exShieldId','stackConfirmed'])delete row.item[key];
        (state.board[owner]['山札']??=[]).push(row.item);
        if(state.initialZoneCounts?.[owner]?.山札!=null)state.initialZoneCounts[owner].山札++;
      }
    }
    state.turnEndWindow.completed.push(choice.id);
    delete state.event.turnEndConfirmed;
    renderAll();
    requestRuling();
  }));
  if (data.step_change) resolutionActions.append(btn(data.step_change.step+'へ進む', () => {
    if (!turnChangeCurrent(snapshot, revision)) return;
    const {turn,step} = data.step_change;
    const moves=[
      ...(data.step_change.ninjaReturns||[]).map(move=>({...move,zone:'バトルゾーン',destination:'山札'})),
      ...(data.step_change.pendingCards||[]).map(move=>({...move,destination:'墓地'}))
    ].map(move=>({...move,row:findEntry(move.id)}));
    if(moves.some(({row,player,zone,owner})=>!row||row.player!==player||row.zone!==zone||!state.board[owner]))return;
    for(const {row,player,zone,owner,destination} of moves){
      const item=row.item, origin=state.board[player][zone];
      origin.splice(origin.indexOf(item),1);
      for(const key of ['pendingZone','ninjaReturn','gStrikeRestricted','tapped','faceUp','shieldGroup','shieldPending',
        'shieldFortified','evolutionBaseOf','stackPosition','exShieldId','zRushActive'])delete item[key];
      (state.board[owner][destination]??=[]).push(item);
      if(zone==='手札'&&Object.hasOwn(state.initialHandCounts||{},player))state.initialHandCounts[player]--;
      if(zone==='シールドゾーン')delete state.shieldCountsConfirmed?.[player];
      if(zone==='山札'&&state.initialZoneCounts?.[player]?.山札!=null)state.initialZoneCounts[player].山札--;
      if(destination==='山札'&&state.initialZoneCounts?.[owner]?.山札!=null)state.initialZoneCounts[owner].山札++;
    }
    if (state.turn !== turn || step === 'ターン開始時') delete state.chargedTurn;
    if(step==='ターン開始時'){
      delete state.attack;
      delete state.attackedIds;
      delete state.turnEndWindow;
      delete state.forbiddenSealUsed;
      for(const {item,player} of entries()){
        delete item.gStrikeRestricted;
        if(player===turn)delete item.zRushActive;
      }
    }
    const opening = step === 'ターン開始時' ? 'later' : state.event.openingDraw || state.openingDraw;
    state.openingDraw = opening;
    state.turn = turn;
    state.step = step;
    if(Object.hasOwn(data.step_change,'extraTurnQueue')){
      if(data.step_change.extraTurnQueue===null){
        delete state.extraTurnQueue;
        delete state.regularTurnAfterExtras;
      }else{
        state.extraTurnQueue=data.step_change.extraTurnQueue;
        state.regularTurnAfterExtras=data.step_change.regularTurnAfterExtras;
      }
    }
    const next = {
      ターン開始時:{basicKind:'turn_start'},
      ドローステップ:{basicKind:'turn_draw',openingDraw:'later'},
      マナチャージステップ:{basicKind:'mana_charge',actor:turn,alreadyCharged:'no'}
    };
    state.event = {type:'basic',...(next[step] || {basicKind:'step_transition'})};
    resolutionActions.replaceChildren();
    renderAll();
    answer.textContent = turn+'の'+step+'に進みました。'+
      (data.step_change.pendingCards?.length?'保留状態のカードを墓地に反映しました。':'');
  }));
  const untap = data.untap_change;
  if (untap) resolutionActions.append(btn(untap.ids.length ? '同時にアンタップして開始時の能力へ' : '開始時の能力へ', () => {
    if (!turnChangeCurrent(snapshot, revision)) return;
    const rows = untap.ids.map(findEntry);
    if (rows.some(row=>!row || row.player!==untap.player || row.item.tapped!==true)) return;
    for (const row of rows) row.item.tapped = false;
    if(untap.silent?.length){
      state.event.turnTriggers=[...(state.event.turnTriggers||[]),...untap.silent.map(item=>({...item,silent:true}))];
      delete state.event.turnTriggersConfirmed;
    }
    state.event.untapApplied = true;
    resolutionActions.replaceChildren();
    renderBoard();
    renderEvent();
    refresh();
    answer.textContent = 'アンタップを盤面に反映しました。待機した能力を確認してください。';
  }));
  const draw = data.turn_draw_change;
  if (draw) {
    const applyDraw = (item, index) => {
      if (!turnChangeCurrent(snapshot, revision)) return;
      const board = state.board[draw.player];
      if (index !== null) board['山札'].splice(index,1);
      (board['手札'] ??= []).push(item);
      ((state.initialZoneCounts ??= {})[draw.player] ??= {})['山札'] = draw.remaining;
      if (Object.hasOwn(state.initialHandCounts || {}, draw.player)) state.initialHandCounts[draw.player]++;
      state.event.drawRecorded = true;
      resolutionActions.replaceChildren();
      renderBoard();
      renderEvent();
      refresh();
      if (typeof renderInitialCounts === 'function') renderInitialCounts();
      if (draw.gameOver) finishGame({loser:draw.player,winner:otherPlayer(draw.player)});
      else answer.textContent = 'ドローを盤面に反映しました。';
    };
    const deck = state.board[draw.player]['山札'] || [];
    for (const [index,item] of deck.entries()) resolutionActions.append(btn('山札の一番上として引く：'+name(item),
      () => applyDraw(item,index)));
    if (deck.length <= draw.remaining) resolutionActions.append(btn('未登録の山札の一番上を引く', () => {
      if (!turnChangeCurrent(snapshot, revision)) return;
      choose('引いたカードを登録', choice=>applyDraw({...choice,id:++serial},null), true);
    }));
  }
  for (const item of data.turn_trigger_choices || []) {
    resolutionActions.append(btn(item.player+'の「'+item.label+'」の解決を記録', () => {
      if (!turnChangeCurrent(snapshot, revision)) return;
      setEvent('turnCompleted', [...(state.event.turnCompleted || []),item.id]);
      renderEvent();
      requestRuling();
    }));
  }
}
function finishGame(result) {
  state.gameResult = result;
  resolutionActions.replaceChildren();
  if (typeof savePendingSession === 'function') savePendingSession();
  answer.textContent = result.winner+'が勝利し、'+result.loser+'が敗北しました。ゲームは終了しています。';
}
function resumeAttack(){
  const attack=state.attack;
  const kind={declared:'attack_window',block:'block',blocked:'block_window',unblocked:'block_window',
    result:'attack_result',ending:'attack_finish',end_started:'attack_finish'}[attack?.stage];
  if(!kind)return;
  state.event={type:'basic',basicKind:kind,eventTurn:attack.turn,eventStep:'攻撃ステップ',attackCompleted:attack.completed||[]};
  if(attack.defenseReady)state.event.attackDefenseReady='yes';
  if(attack.stage==='result')Object.assign(state.event,attackResultFields(attack));
  renderAll();
}
function attackResultFields({attacker,target,blocker}){
  const defender=blocker||target;
  return {reachesPlayer:defender==='player'?'yes':'no',shieldBreakerRef:attacker,
    ...(defender==='player'?{}:{battleMode:blocker?'blocker':'target',battleAttacker:attacker,battleDefender:defender})};
}
function enterAttackEnd(snapshot,revision){
  if(!turnChangeCurrent(snapshot,revision)||!state.attack)return;
  state.attack={...state.attack,stage:'ending',completed:[]};
  resumeAttack();
  requestRuling();
}
function addAttackProgress(data,snapshot,revision){
  for(const choice of data.attack_choices||[]){
    resolutionActions.append(btn(choice.label+' の処理を記録',()=>{
      if(!turnChangeCurrent(snapshot,revision))return;
      state.attack.completed=[...(state.event.attackCompleted||[]),choice.id];
      setEvent('attackCompleted',state.attack.completed);
      if(state.attack.stage==='unblocked')renderEvent();
      requestRuling();
    }));
  }
  const change=data.attack_change;
  if(!change)return;
  const label={declared:'攻撃を確定して攻撃クリーチャーをタップ',block:'ブロックの指定へ進む',
    blocked:'ブロックを確定してブロッカーをタップ',
    unblocked:change.guardman?'ガードマンをタップして能力の処理へ':'ブロックされなかった時の能力へ',
    result:change.guardman?'ガードマンをタップしてバトルへ':change.blocker?'効果解決後のバトルへ':'ブロックせず攻撃の結果へ',
    shields_selected:'ブレイクするシールドを記録',ending:'攻撃終了の処理へ',
    end_started:'攻撃終了時の能力を待機させる',finished:'この攻撃の終了を確定'}[change.stage];
  resolutionActions.append(btn(change.tapOrder?'選んだ順にタップして最終攻撃先を確定':label,()=>{
    if(!turnChangeCurrent(snapshot,revision))return;
    if(change.tapOrder){
      const rows=change.tapOrder.map(findEntry);
      if(rows.some(row=>!row||row.zone!=='バトルゾーン'||row.item.tapped!==false))return;
      for(const row of rows)row.item.tapped=true;
      if(change.target)state.attack.target=change.target;
    }else if(change.guardman){
      const row=findEntry(change.guardman);
      if(!row||row.zone!=='バトルゾーン'||row.item.tapped!==false)return;
      row.item.tapped=true;
      state.attack.target=change.target;
    }
    if(change.stage==='declared'){
      const row=findEntry(change.attacker);
      if(!row||row.zone!=='バトルゾーン'||row.item.tapped!==false)return;
      row.item.tapped=true;
      if(!(state.attackedIds??=[]).includes(change.attacker))state.attackedIds.push(change.attacker);
      state.attack=change;
      state.event={type:'basic',basicKind:'attack_window',eventTurn:change.turn,eventStep:'攻撃ステップ'};
    }else if(change.stage==='block'){
      state.attack={...state.attack,stage:'block'};
      state.event={type:'basic',basicKind:'block',eventTurn:state.attack.turn,eventStep:'攻撃ステップ'};
    }else if(change.stage==='blocked'){
      if(!change.tapOrder){
        const row=findEntry(change.blocker);
        if(!row||row.zone!=='バトルゾーン'||row.item.tapped!==false)return;
        row.item.tapped=true;
      }
      state.attack={...state.attack,stage:'blocked',blocker:change.blocker,windowTriggers:change.triggers,completed:[]};
      resumeAttack();
    }else if(change.stage==='unblocked'){
      state.attack={...state.attack,stage:'unblocked',windowTriggers:change.triggers,completed:[]};
      resumeAttack();
    }else if(change.stage==='ending'){
      enterAttackEnd(snapshot,revision);
      return;
    }else if(change.stage==='end_started'){
      state.attack={...state.attack,stage:'end_started',windowTriggers:change.triggers,completed:[],
        effects:state.event.attackEffects||''};
      resumeAttack();
    }else if(change.stage==='finished'){
      const effects=state.attack.effects;
      delete state.attack;
      state.event={type:'basic',basicKind:'attack_declaration',eventStep:'攻撃ステップ'};
      resolutionActions.replaceChildren();
      renderAll();
      answer.textContent='この攻撃は終了しました。'+(effects?'消滅した効果：'+effects:'');
      return;
    }else if(change.stage==='shields_selected'){
      state.attack.selectedShields=change.groups;
      if(change.preBreakTriggers?.length){
        state.attack.preBreakTriggers=change.preBreakTriggers;
        state.attack.preBreakCompleted=0;
      }
      delete state.event.recordShieldSelection;
      resolutionActions.replaceChildren();
      renderAll();
      if(change.preBreakTriggers?.length)requestRuling();
      else answer.textContent='選択済みのシールドを記録しました。ブレイク前の効果を処理してから裁定を確認してください。';
      return;
    }else if(change.stage==='result'){
      state.attack={...state.attack,stage:'result',blocker:change.blocker};
      resumeAttack();
    }
    resolutionActions.replaceChildren();
    renderAll();
    requestRuling();
  }));
}

function addPreBreakControls(choice,snapshot,revision){
  const apply=(item,index)=>{
    if(!turnChangeCurrent(snapshot,revision)||(state.attack?.preBreakCompleted||0)!==choice.index)return;
    if(choice.shieldTop){
      const board=state.board[choice.player];
      if(index!==null)board['山札'].splice(index,1);
      item.faceUp=false;
      item.shieldGroup='shield-'+item.id;
      (board['シールドゾーン']??=[]).push(item);
      ((state.initialZoneCounts??={})[choice.player]??={})['山札']=choice.remaining;
      state.event.preBreakDeckCount=String(choice.remaining);
    }
    state.attack.preBreakCompleted=choice.index+1;
    renderAll();
    if(choice.gameOver)finishGame({winner:otherPlayer(choice.player),loser:choice.player});
    else requestRuling();
  };
  if(!choice.shieldTop){
    resolutionActions.append(btn(choice.label+' の解決を記録',()=>apply(null,null)));
    return;
  }
  const deck=state.board[choice.player]['山札']||[];
  for(const [i,item] of deck.entries())resolutionActions.append(btn('山札の一番上としてシールド化 · '+name(item),()=>apply(item,i)));
  if(deck.length<=choice.remaining)resolutionActions.append(btn('山札の一番上を裏向きでシールド化',()=>{
    if(!turnChangeCurrent(snapshot,revision))return;
    apply({id:++serial,kind:'不明なカード',label:'裏向きのカード'},null);
  }));
}

function addSealControls(data,snapshot,revision){
  if(data.seal_checked&&(!state.event.entryOutcome||state.event.entryOutcome==='entered')){
    resolutionActions.append(btn('封印の判定を記録して登場時の能力へ',()=>{
      if(!turnChangeCurrent(snapshot,revision))return;
      state.event.sealRemovalApplied=true;renderAll();requestRuling();
    }));
  }
  for(const choice of data.seal_choices||[])resolutionActions.append(btn('《'+choice.name+'》の封印を1枚外す',()=>{
    if(!turnChangeCurrent(snapshot,revision))return;
    choose('墓地に置いた封印のカードを登録',item=>{
      if(!turnChangeCurrent(snapshot,revision))return;
      const row=findEntry(choice.id);
      if(!row||row.zone!=='バトルゾーン'||row.player!==choice.player||row.item.sealCount!==choice.remaining+1)return;
      row.item.sealCount=choice.remaining;
      (state.board[choice.owner]['墓地']??=[]).push({...item,id:++serial});
      state.event.sealRemovalApplied=true;
      if(choice.forbidden)(state.forbiddenSealUsed??={})[choice.owner]=true;
      renderAll();
      requestRuling();
    },true);
  }));
}

function addNinjaProgress(change,snapshot,revision){
  const label=change.stage==='declared'?'ニンジャ・ストライクを宣言する':
    change.summon?'コストを支払わず召喚して攻撃の処理へ':
    change.remaining?.length?'この宣言を解決済みにする':'召喚せず攻撃の処理へ戻る';
  resolutionActions.append(btn(label,()=>{
    if(!turnChangeCurrent(snapshot,revision))return;
    const row=findEntry(change.id);
    if(change.summon&&(!row||row.zone!=='手札'||row.player!==change.player))return;
    const attack=state.attack;
    if(change.stage==='declared'){
      attack.ninja={ids:change.ids||[change.id],player:change.player};
      resolutionActions.replaceChildren();
      renderAll();
      answer.textContent='使用宣言を記録しました。解決時のマナの総枚数を入力してください。';
      return;
    }
    if(!change.summon&&change.remaining?.length){
      attack.ninja.ids=change.remaining;
      for(const key of ['ninjaResolveRef','ninjaManaCount','ninjaSummonConfirmed','ninjaSkip'])delete state.event[key];
      resolutionActions.replaceChildren();
      renderAll();
      answer.textContent='残りの使用宣言を解決してください。';
      return;
    }
    delete attack.ninja;
    (attack.ninjaClosed??=[]).push(change.player);
    if(change.summon){
      (attack.ninjaUsed??=[]).push(row.player);
      const board=state.board[row.player];
      board['手札'].splice(board['手札'].indexOf(row.item),1);
      if(Object.hasOwn(state.initialHandCounts||{},row.player))state.initialHandCounts[row.player]--;
      row.item.tapped=false;
      row.item.ninjaReturn=true;
      row.item.ninjaReturnPlayer=change.player;
      (board['バトルゾーン']??=[]).push(row.item);
      if(attack.stage==='declared')(attack.defenseTriggers??=[]).push(...change.triggers);
      else (attack.windowTriggers??=[]).push(...change.triggers.map(label=>({player:row.player,label})));
    }
    resumeAttack();
    requestRuling();
  }));
}

function addAttackOutcomeControls(data,snapshot,revision){
  if (data.game_result) resolutionActions.append(btn('勝敗を確定してゲームを終了',()=>{
    if (turnChangeCurrent(snapshot,revision))finishGame(data.game_result);
  }));
  const change=data.shield_break_change;
  if (!change) return;
  const stage=change.stage;
  const effect=state.event.basicKind==='shield_effect';
  const labels={
    pending:effect?'移動するシールドを確定して使用宣言へ':'ブレイクを確定して使用宣言へ',
    replacement:'置換先への移動を盤面に反映',
    hand:change.sabaki?'手札に加えてサバキZの宣言へ':'手札に加えて宣言した能力を処理',
    sabaki:'サバキZの宣言を確定して解決へ'
  };
  resolutionActions.append(btn(labels[stage],()=>{
    if (!turnChangeCurrent(snapshot,revision))return;
    const rows=change.ids.map(findEntry);
    const graveRows=(change.graveIds||[]).map(findEntry);
    const saverRows=(change.saverMoves||[]).map(move=>({row:findEntry(move.id),owner:move.owner}));
    if(saverRows.some(({row,owner})=>!row||row.player!==change.player||row.zone!=='バトルゾーン'||!state.board[owner]))return;
    if([...rows,...graveRows].some(row=>!row||row.player!==change.player||
      row.zone!==(stage==='sabaki'?'手札':'シールドゾーン')||
      (row.zone==='シールドゾーン'&&(row.item.shieldPending===true)!==(stage==='hand'))))return;
    const event=state.event;
    const board=state.board[change.player];
    for(const {row,owner} of saverRows){
      board['バトルゾーン'].splice(board['バトルゾーン'].indexOf(row.item),1);
      delete row.item.tapped;
      delete row.item.gStrikeRestricted;
      delete row.item.exShieldId;
      (state.board[owner]['墓地']??=[]).push(row.item);
    }
    const moves=stage==='sabaki'?[[rows,'墓地']]:[[graveRows,'墓地'],[stage==='hand'?rows:[],'手札']];
    if(moves.some(([batch])=>batch.length)){
      const leavingShield=new Set();
      for(const [batch,destination] of moves)for(const {zone,item} of batch){
        const origin=board[zone];
        origin.splice(origin.indexOf(item),1);
        if(zone==='シールドゾーン')leavingShield.add(String(item.id));
        delete item.faceUp;
        delete item.shieldGroup;
        delete item.shieldPending;
        delete item.shieldFortified;
        (board[destination]??=[]).push(item);
        if(Object.hasOwn(state.initialHandCounts||{},change.player)){
          if(zone==='手札')state.initialHandCounts[change.player]--;
          if(destination==='手札')state.initialHandCounts[change.player]++;
        }
      }
      for(const {item} of entries())if(leavingShield.has(String(item.exShieldId)))item.exShieldId='none';
    }
    let resolving=false;
    if(stage==='pending'){
      for(const row of rows)row.item.shieldPending=true;
      event.breakStage='pending';
      if(change.pendingGroups)event.breakGroups=change.pendingGroups;
      if(graveRows.length||saverRows.length){
        event.breakReplaced=true;
      }
    } else if(stage==='hand'&&change.sabaki){
      event.breakStage='sabaki';
      event.shieldArrivals=change.ids;
      event.shieldOriginal=change.declarations;
    } else if(change.declarations?.length){
      const {event:before}=JSON.parse(snapshot);
      state.event={type:'guided_multiple',basicKind:'shield_order',shieldOriginal:change.declarations,
        declarationsConfirmed:'yes',eventTurn:before.turn,eventStep:before.step};
      resolving=true;
    } else event.breakStage='done';
    resolutionActions.replaceChildren();
    renderAll();
    answer.textContent={
      pending:'使用宣言待ちにしました。宣言した能力を記録してください。',
      replacement:'置換先への移動を盤面に反映しました。',
      hand:change.sabaki?'シールドを手札に加えました。サバキZの宣言を確認してください。':'移動したカードを手札に反映しました。',
      sabaki:'サバキZの宣言と裁きの紋章の移動を記録しました。'
    }[stage];
    if(resolving)requestRuling();
    else if(!effect&&event.breakStage==='done'&&state.attack?.stage==='result'){
      const updated=$('json').textContent;
      resolutionActions.append(btn('攻撃終了の処理へ',()=>enterAttackEnd(updated,revision)));
    }
  }));
}
function addShieldExecutionControls(choice,snapshot,revision){
  if(choice.spell)resolutionActions.append(btn('《デーモン・ハンド》のS・トリガーを実行',()=>{
    if(!turnChangeCurrent(snapshot,revision))return;
    state.event.shieldSpellId=choice.id;
    state.event.shieldSpellPlayer=choice.player;
    renderEvent();refresh();
    resolutionActions.replaceChildren();
    answer.textContent='破壊する対象と、実行条件を指定してください。';
  }));
  for(const id of choice.strike||[]){
    const row=findEntry(id);
    if(!row)continue;
    resolutionActions.append(btn('G・ストライクで《'+name(row.item)+'》を選ぶ［個体 '+id+'］',()=>{
      if(!turnChangeCurrent(snapshot,revision))return;
      row.item.gStrikeRestricted=true;
      (state.event.shieldCompleted??=[]).push(choice.id);
      renderAll();
      requestRuling();
    }));
  }
}
function addShieldSummon(choice,snapshot,revision){
  const summon=choice.summon;
  resolutionActions.append(btn('《'+summon.name+'》をコストなしで召喚して解決を記録',()=>{
    if(!turnChangeCurrent(snapshot,revision))return;
    const row=findEntry(summon.id);
    if(!row||row.player!==summon.player||row.zone!=='手札'||name(row.item)!==summon.name)return;
    if(!confirm('召喚を妨げる効果、出る際の置換、別途記録が必要な誘発がないことを確認してください。'))return;
    const board=state.board[row.player];
    board['手札'].splice(board['手札'].indexOf(row.item),1);
    row.item.tapped=false;
    (board['バトルゾーン']??=[]).push(row.item);
    if(Object.hasOwn(state.initialHandCounts||{},row.player))state.initialHandCounts[row.player]--;
    if(summon.entry){
      (state.event.shieldOriginal??=[]).push({player:row.player,kind:'通常の誘発',cardName:summon.name,abilityLabel:summon.entry});
    }
    (state.event.shieldCompleted??=[]).push(choice.id);
    renderAll();
    requestRuling();
  }));
}
function addBoardChange(data, snapshot, revision) {
  const execution = data.execution;
  const change = data.board_change || {kind:'tap', ids:[]};
  const button = document.createElement('button');
  button.textContent = execution ? (execution.kind === 'summon' ? '支払いを確定して召喚' : '支払いを確定して呪文を解決')
    : change.charge ? '通常のマナチャージを盤面に反映'
    : change.kind === 'tap' ? '選んだマナをタップ'
    : change.kind === 'tapReplacement' ? 'タップ置換の結果を反映' : '判定された移動を反映';
  if(data.shield_cast)button.textContent='S・トリガーの呪文を解決して盤面に反映';
  button.onclick = () => {
    if ($('json').textContent !== snapshot || (revision !== null && historyRevision !== revision)) {
      answer.textContent = 'フォームが変わりました。反映する前に裁定を確認してください。';
      button.remove();
      return;
    }
    if (typeof recordedEntries !== 'undefined' &&
        (recordedEntries.length || resolvedAbilities.length || Object.keys(grActions).length ||
          Object.keys(zoneActions).length)) {
      answer.textContent = '登場・解決の履歴が残っています。盤面に直接反映する前に履歴を確認してください。';
      return;
    }
    const rows = change.ids.map(findEntry);
    if (rows.some(row => !row || row.player !== change.player || row.zone !== change.origin)) return;
    const hyper = (change.hyperIds || []).map(findEntry);
    const backShield = change.backShieldId ? findEntry(change.backShieldId) : null;
    if (hyper.some(row=>!row||row.player!==change.player||row.zone!=='バトルゾーン'||row.item.tapped!==false)) return;
    if (change.backShieldId && (!backShield||backShield.zone!=='シールドゾーン'||backShield.player!==change.player)) return;
    const spent = change.discardId ? findEntry(change.discardId) : null;
    const source = execution ? findEntry(execution.id) : null;
    const evolutionBase = execution?.evolutionBase ? findEntry(execution.evolutionBase) : null;
    const target = execution?.target ? findEntry(execution.target) : null;
    const mass = (execution?.movements || []).map(item=>({...item,row:findEntry(item.id)}));
    const rebuilt = (execution?.rebuilt || []).map(item=>({...item,base:findEntry(item.id),top:findEntry(item.topId),
      underRows:item.under.map(findEntry)}));
    if (change.discardId && (!spent || spent.zone !== '手札' || spent.player !== change.player)) return;
    if (execution && (!source || source.zone !== '手札' || source.player !== execution.player)) return;
    if (execution?.evolutionBase && (!evolutionBase || evolutionBase.zone!=='バトルゾーン' ||
        evolutionBase.player!==execution.player || evolutionBase.item.evolutionBaseOf ||
        evolutionBase.item.tapped!==execution.tapped)) return;
    if (execution?.target && (!target || target.player !== execution.targetPlayer || target.zone !== 'バトルゾーン')) return;
    if (mass.some(item=>!item.row || item.row.zone !== (item.origin || 'バトルゾーン') ||
      item.row.player !== item.player || !state.board[item.owner] ||
      (item.creatureId && !findEntry(item.creatureId)))) return;
    if (rebuilt.some(item=>!item.base || !item.top || item.base.zone!=='バトルゾーン' ||
      item.top.zone!=='バトルゾーン' || item.base.player!==item.player || item.top.player!==item.player ||
      item.underRows.some(row=>!row||row.zone!=='バトルゾーン'||row.player!==item.player))) return;
    const manaMoves = [];
    function move(row, owner, zone, placementReasons = []) {
      const handCounts = state.initialHandCounts || {};
      if (row.zone === '手札' && Object.hasOwn(handCounts,row.player)) handCounts[row.player]--;
      if (zone === '手札' && Object.hasOwn(handCounts,owner)) handCounts[owner]++;
      if (zone === 'マナゾーン' && (row.zone === 'バトルゾーン' ||
          (change.kind === 'tapReplacement' && row.zone === '手札'))) {
        manaMoves.push({id:String(row.item.id),sourcePlayer:row.player,owner,origin:row.zone,
          destination:zone,placement_reasons:placementReasons});
      }
      const origin = state.board[row.player][row.zone];
      origin.splice(origin.indexOf(row.item), 1);
      delete row.item.tapped;
      delete row.item.gStrikeRestricted;
      delete row.item.ninjaReturn;
      delete row.item.pendingZone;
      delete row.item.faceUp;
      delete row.item.shieldGroup;
      delete row.item.shieldPending;
      delete row.item.shieldFortified;
      if (row.zone === 'シールドゾーン') delete state.shieldCountsConfirmed?.[row.player];
      if (zone === 'シールドゾーン') delete state.shieldCountsConfirmed?.[owner];
      delete row.item.evolutionBaseOf;
      delete row.item.stackPosition;
      delete row.item.stackConfirmed;
      delete row.item.exShieldId;
      (state.board[owner][zone] ??= []).push(row.item);
    }
    if (change.kind === 'tap') {
      if (spent) move(spent, spent.player, '墓地');
      if (backShield) move(backShield, backShield.player, '墓地');
      for (const row of hyper) row.item.tapped = true;
      for (const row of rows) row.item.tapped = true;
      state.event.manaIds = [];
    } else if (change.kind === 'move') {
      if (change.charge && change.handCount!=null) (state.initialHandCounts??={})[change.player]=change.handCount;
      for (const row of rows) {
        move(row, change.owner, data.destination, change.placement_reasons);
        if (data.destination === 'マナゾーン') row.item.tapped = change.manaTapped;
      }
      if (change.charge){
        state.chargedTurn=change.player;
        state.event.alreadyCharged='yes';
        delete state.event.chargeRef;
        if(change.handCount!=null)state.event.handCount=String(change.handCount-1);
      }
    } else if (change.kind === 'tapReplacement') {
      for (const row of rows) {
        move(row, change.owner, data.destination, change.placement_reasons);
        if (data.destination === 'マナゾーン') row.item.tapped = change.manaTapped;
      }
      state.event.tapResultApplied = true;
    }
    if (execution?.kind === 'summon') {
      const time = {eventTurn:state.event.eventTurn, eventStep:state.event.eventStep};
      move(source, execution.player, 'バトルゾーン');
      if(evolutionBase){
        const {item:base}=evolutionBase, {item:top}=source;
        const baseId=String(base.id), topId=String(top.id);
        const stack=entries().filter(row=>row.item.evolutionBaseOf===baseId);
        for(const {item} of stack){
          item.evolutionBaseOf=topId;
          item.stackPosition++;
        }
        base.evolutionBaseOf=topId;
        base.stackPosition=1;
        top.stackConfirmed=true;
        top.tapped=execution.tapped;
        if(base.gStrikeRestricted)top.gStrikeRestricted=true;
        delete base.gStrikeRestricted;
        state.attackedIds=(state.attackedIds||[]).map(id=>id===baseId?topId:id);
      }
      state.event = {...time, type:'enter', actor:execution.player, enteredCard:source.item.card,
        enteredId:source.item.id, originZone:'手札',
        method:['S・トリガー','S・バック'].includes(execution.route)?execution.route:'召喚',
        summonDiscardId:spent?.item.id,
        summonTapIds:hyper.map(row=>String(row.item.id)),
        mana:rows.length?'yes':'no', resolved:'yes', pending:'no'};
      state.question = 'この登場で誘発した能力をどの順番で解決しますか？';
      renderAll();
      requestRuling();
      return;
    }
    if (execution?.kind === 'spell') {
      if (target && execution.targetDestination !== 'バトルゾーン') {
        move(target, execution.owner, execution.targetDestination, execution.placement_reasons);
      }
      if (target && execution.targetDestination === 'マナゾーン') target.item.tapped = execution.targetTapped;
      move(source, execution.player, '墓地');
      if(data.shield_cast){
        (state.event.shieldCompleted??=[]).push(data.shield_cast.id);
        (state.event.shieldOriginal??=[]).push(...data.shield_cast.triggers);
        for(const key of ['shieldSpellId','shieldSpellTarget','shieldSpellConfirmed','shieldSpellPlayer','replacementChoice'])delete state.event[key];
        renderAll();
        requestRuling();
        return;
      }
    }
    if (execution?.kind === 'massSpell') {
      for (const item of mass) {
        if (item.creatureId) findEntry(item.creatureId).item.exShieldId = 'none';
      }
      for (const item of rebuilt) {
        delete item.base.item.evolutionBaseOf;
        delete item.base.item.stackPosition;
        item.base.item.tapped = item.top.item.tapped;
        item.underRows.forEach((row,index)=>{
          row.item.evolutionBaseOf=String(item.base.item.id);
          row.item.stackPosition=index+1;
        });
      }
      for (const item of mass) {
        move(item.row, item.owner, item.destination, item.placement_reasons);
        if (item.destination === 'マナゾーン') item.row.item.tapped = item.tapped;
      }
      move(source, execution.player, '墓地');
    }
    const departures = change.trackDeparture ? rows.map(row=>({
      id:String(row.item.id),sourcePlayer:row.player,owner:change.owner,destination:data.destination
    })) : execution?.trackDeparture ? [{
      id:String(execution.target),sourcePlayer:execution.targetPlayer,
      owner:execution.owner,destination:execution.targetDestination
    }] : (execution?.departures || []);
    if (manaMoves.length || departures.length) {
      const {event:resolvedEvent, board:beforeBoard} = JSON.parse(snapshot);
      if (state.event.type !== 'tap_replacement') {
        state.event = {type:manaMoves.length?'mana_arrival':'spell_departure',
          eventTurn:resolvedEvent.turn,eventStep:resolvedEvent.step,tapResultApplied:true};
      }
      if (manaMoves.length) state.event.manaArrival = {movements:manaMoves,beforeBoard};
      if (departures.length) state.event.spellDeparture = {beforeBoard,movements:departures};
      state.question = 'この移動で誘発した能力をどの順番で解決しますか？';
      renderAll();
      requestRuling();
      return;
    }
    boardChanged();
    resolutionActions.replaceChildren();
    answer.textContent += '\nフォームに反映しました。';
  };
  resolutionActions.append(button);
}
function addManualControls(item, data) {
  const group = document.createElement('fieldset');
  const title = document.createElement('legend');
  title.textContent = '《' + item.name + '》の手動解決';
  group.append(title);
  const submitManual = action => requestRuling(item.abilityId, null, null, null, action);
  if (data.graveCast) {
    if (data.target) {
      const target = document.createElement('p');
      target.textContent = '墓地の対象：《' + data.target.name + '》';
      group.append(target);
    }
    const skip = document.createElement('button');
    skip.textContent = data.target ? '唱えない' : '対象が墓地にないため完了';
    skip.onclick = () => submitManual({cast: false, moves: []});
    group.append(skip);
    if (!data.target) {
      resolutionActions.append(group);
      return;
    }
  }
  const state = data.cards.map(card => ({...card}));
  const moves = [];
  const previousPositions = [];
  const cardInput = document.createElement('select');
  cardInput.setAttribute('aria-label', '移動するカード');
  const zoneInput = document.createElement('select');
  zoneInput.setAttribute('aria-label', '移動先');
  zoneInput.append(...['バトルゾーン', '手札', '墓地'].map(zone => new Option(zone, zone)));
  const discard = document.createElement('input');
  discard.type = 'checkbox';
  const discardLabel = document.createElement('label');
  discardLabel.append(discard, '手札から捨てた');
  const list = document.createElement('ol');
  const move = document.createElement('button');
  move.textContent = '移動を追加';
  const update = () => cardInput.replaceChildren(...state.map(card =>
    new Option(card.player + 'の' + card.zone + '：《' + card.name + '》［' + card.id + '］', card.id)));
  const undo = btn('最後の移動を取り消す', () => {
    const previous = previousPositions.pop();
    if (!previous) return;
    moves.pop();
    previous.card.player = previous.player;
    previous.card.zone = previous.zone;
    list.lastElementChild.remove();
    undo.disabled = !moves.length;
    update();
    cardInput.value = previous.card.id;
  });
  undo.disabled = true;
  update();
  move.onclick = () => {
    const card = state.find(card => card.id === cardInput.value);
    if (!card || card.zone === zoneInput.value) return;
    if (discard.checked && (card.zone !== '手札' || zoneInput.value !== '墓地')) return;
    previousPositions.push({card, player:card.player, zone:card.zone});
    moves.push({id: card.id, from: card.zone, to: zoneInput.value, discard: discard.checked});
    const row = document.createElement('li');
    row.textContent = '《' + card.name + '》 ' + card.zone + ' → ' + zoneInput.value;
    list.append(row);
    card.zone = zoneInput.value;
    if (['手札', '墓地'].includes(card.zone) && card.owner) card.player = card.owner;
    discard.checked = false;
    undo.disabled = false;
    update();
  };
  const done = document.createElement('button');
  done.textContent = data.graveCast ? '唱えた結果を確定' : '解決結果を確定';
  done.onclick = () => submitManual(data.graveCast ? {cast: true, moves} : {moves});
  const cancel = document.createElement('button');
  cancel.textContent = '入力を取り消す';
  cancel.onclick = () => requestRuling();
  group.append(cardInput, zoneInput, discardLabel, move, list, undo, done, cancel);
  resolutionActions.append(group);
}
function addManaPlacementControls(item, data) {
  const box = document.createElement('fieldset');
  const title = document.createElement('legend');
  title.textContent = '《' + item.name + '》でマナゾーンに置くカードを2枚まで選択';
  box.append(title);
  for (const card of data.manaPlacement) {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = card.id;
    const label = document.createElement('label');
    label.append(checkbox, '《' + card.name + '》［個体 ' + card.id + '］');
    box.append(label);
  }
  const confirm = document.createElement('button');
  confirm.textContent = 'マナゾーンへの移動を確定';
  const selected = () => [...box.querySelectorAll('input:checked')].map(input=>input.value);
  box.oninput = () => {confirm.disabled = selected().length > 2;};
  confirm.onclick = () => requestRuling(item.abilityId, null, null, {cards:selected()});
  box.append(confirm);
  resolutionActions.append(box);
}
function addRecoverSpellsControls(item, data) {
  const box = document.createElement('fieldset');
  const title = document.createElement('legend');
  title.textContent = '《' + item.name + '》の能力';
  const guidance = document.createElement('p');
  guidance.textContent = data.required
    ? '墓地のクリーチャーを1体選んでください。候補が未登録なら墓地に追加してください。'
    : '登録済みの墓地の' + data.recoverType + '：' + data.grave.length +
      '枚。戻すカードを' + data.recoverCount + '枚まで選んでください。候補が未登録なら墓地に追加してください。';
  const confirm = document.createElement('button');
  confirm.textContent = '手札に戻すカードを確定';
  box.append(title, guidance);
  for (const card of data.grave) {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = card.id;
    const option = document.createElement('label');
    option.append(checkbox, '《' + card.name + '》［個体 ' + card.id + '］');
    box.append(option);
  }
  const none = document.createElement('input');
  if (data.required && !data.grave.length) {
    none.type = 'checkbox';
    const label = document.createElement('label');
    label.append(none, '墓地に選べるクリーチャーがいない');
    box.append(label);
  }
  const selected = () => [...box.querySelectorAll('input:checked')]
    .filter(input => input !== none).map(input => input.value);
  function refresh() {
    confirm.disabled = data.required
      ? (data.grave.length ? selected().length !== 1 : !none.checked)
      : selected().length > data.recoverCount;
  }
  box.oninput = refresh;
  confirm.onclick = () => requestRuling(item.abilityId, null, null,
    {cards: selected(), noneEligible: none.checked});
  box.append(confirm);
  resolutionActions.append(box);
  refresh();
}
function handRegistration(item, player, currentDraft) {
  const register = document.createElement('button');
  register.textContent = '未登録の手札を追加';
  register.onclick = () => {
    if (submit.disabled) return;
    const snapshot = $('json').textContent;
    choose(player + 'の未登録の手札を検索', result => {
      if (submit.disabled || $('json').textContent !== snapshot) return;
      const draft = {abilityId:item.abilityId,...currentDraft()};
      (state.board[player]['手札'] ??= []).push({...result,id:++serial});
      boardChanged();
      requestRuling(null,null,null,null,null,draft);
    });
  };
  return register;
}
function discardDestinationOptions(destinations) {
  const labels = {grave:'墓地',mana:'マナゾーン',field:'バトルゾーンに出す'};
  return [new Option('移動先を選択',''),...destinations.map(value=>new Option(labels[value],value))];
}
function baikenReturnLine(card) {
  const returned = card.returned_card;
  return returned ? '\n  《' + returned.name + '》を' + returned.player + 'の手札に戻した' : '';
}
function baikenReturnSelect(data, label) {
  const input = document.createElement('select');
  input.setAttribute('aria-label',label);
  input.append(new Option('手札に戻さない',''),new Option('バイケン自身を手札に戻す','self'),
    ...(data.baikenTargets || []).map(card=>{
      const option = new Option(card.player+'：《'+card.name+'》［個体 '+card.id+'］'+
        (card.selectable ? '' : ' — '+card.reason),card.id);
      option.disabled = !card.selectable;
      return option;
    }));
  return input;
}
function addDiscardTwoControls(item, data, draft) {
  const box = document.createElement('fieldset');
  const title = document.createElement('legend');
  title.textContent = '《' + item.name + '》の能力';
  const count = document.createElement('input');
  count.type = 'number';
  count.min = data.hand.length;
  count.step = 1;
  count.value = draft?.total ?? '';
  const label = document.createElement('label');
  label.append(data.player + 'の現在の手札の総枚数', count);
  const status = document.createElement('p');
  const confirm = document.createElement('button');
  confirm.textContent = '捨てるカードを確定';
  const picks = data.hand.map(card => {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = draft?.selected.includes(card.id) ?? false;
    const option = document.createElement('label');
    option.append(checkbox, '《' + card.name + '》［個体 ' + card.id + '］');
    let replacement;
    let returned;
    if (card.discardOptions?.length) {
      replacement = document.createElement('select');
      replacement.setAttribute('aria-label', card.name + '［個体 ' + card.id + '］の置換');
      replacement.append(...discardDestinationOptions(card.discardOptions));
      replacement.value = draft?.replacements[card.id] || '';
      option.append(replacement);
      if (card.discardOptions.includes('field')) {
        returned = baikenReturnSelect(data, 'バイケン［個体 ' + card.id + '］で手札に戻すカード');
        returned.value = draft?.returns?.[card.id] || '';
        option.append(returned);
      }
    }
    return {card, checkbox, option, replacement, returned};
  });
  const selected = () => picks.filter(pick => pick.checkbox.checked).map(pick => pick.card.id);
  const register = handRegistration(item,data.player,()=>({
    total:data.handCount ?? count.valueAsNumber, selected:selected(),
    replacements:Object.fromEntries(picks.filter(pick=>pick.replacement)
      .map(pick=>[pick.card.id,pick.replacement.value])),
    returns:Object.fromEntries(picks.filter(pick=>pick.returned).map(pick=>[pick.card.id,pick.returned.value]))
  }));
  function refresh() {
    const total = data.handCount ?? count.valueAsNumber;
    const known = Number.isInteger(total) && total >= data.hand.length;
    const needed = known ? Math.min(data.discardCount, total) : null;
    register.hidden = !known || picks.length >= total;
    status.textContent = !known ? '現在の手札の総枚数を入力してください。'
      : needed > picks.length ? '捨てるカードを手札に登録してください。'
      : data.player + 'が選んだカードを' + needed + '枚記録してください。';
    for (const pick of picks) {
      if (pick.replacement) pick.replacement.disabled = !pick.checkbox.checked;
      if (pick.returned) pick.returned.hidden = !pick.checkbox.checked || pick.replacement.value!=='field';
    }
    confirm.disabled = !known || selected().length !== needed ||
      picks.some(pick=>pick.checkbox.checked&&pick.replacement&&!pick.replacement.value);
  }
  box.oninput = refresh;
  confirm.onclick = () => {
    const action = {cards: selected()};
    action.discardReplacements = Object.fromEntries(picks.filter(pick=>pick.checkbox.checked&&pick.replacement)
      .map(pick=>[pick.card.id,pick.replacement.value]));
    action.baikenReturns = Object.fromEntries(picks.filter(pick=>pick.returned&&!pick.returned.hidden&&pick.returned.value)
      .map(pick=>[pick.card.id,pick.returned.value]));
    if (data.handCount == null) action.handCount = count.valueAsNumber;
    requestRuling(item.abilityId, null, null, action);
  };
  const totalControl = data.handCount == null ? label
    : document.createTextNode(data.player + 'の現在の手札：' + data.handCount + '枚');
  box.append(title, totalControl, status, ...picks.map(pick => pick.option), register, confirm);
  resolutionActions.append(box);
  refresh();
}
function addSingleDiscardControls(box, item, data, draft, beforeDraw) {
  const discard = document.createElement('select');
  discard.setAttribute('aria-label', beforeDraw ? '先に捨てるカード' : '捨てるカード');
  discard.append(new Option('手札から選択', ''), ...data.hand.map(
    card => new Option(card.name + '［個体 ' + card.id + '］', card.id)));
  discard.value = data.hand.some(card=>card.id===draft?.discard) ? draft.discard : '';
  const confirm = document.createElement('button');
  confirm.textContent = beforeDraw ? '先に捨てるカードを確定' : '捨てるカードを確定';
  const replacement = document.createElement('select');
  replacement.setAttribute('aria-label','捨て札の置換');
  const returned = baikenReturnSelect(data,'バイケンで手札に戻すカード');
  function update() {
    returned.hidden = replacement.hidden || replacement.value !== 'field';
    confirm.disabled = !discard.value || (!replacement.hidden && !replacement.value);
  }
  discard.onchange = () => {
    const options = data.hand.find(card=>card.id===discard.value)?.discardOptions || [];
    replacement.hidden = !options.length;
    replacement.replaceChildren(...discardDestinationOptions(options));
    returned.value = '';
    update();
  };
  replacement.onchange = update;
  discard.onchange();
  if (draft?.replacement) {
    replacement.value = draft.replacement;
    returned.value = draft.returned || '';
    update();
  }
  confirm.onclick = () => {
    const action = beforeDraw ? {cards:[discard.value]} : {discard:discard.value};
    if (!replacement.hidden) action.discardReplacements = {[discard.value]: replacement.value};
    if (!returned.hidden && returned.value) action.baikenReturns = {[discard.value]: returned.value};
    requestRuling(item.abilityId,null,null,action);
  };
  box.append(discard,replacement,returned);
  if (data.handCount > data.hand.length) {
    box.append(handRegistration(item,data.player,()=>({
      discard:discard.value,replacement:replacement.value,returned:returned.value
    })));
  }
  box.append(confirm);
}
function addDiscardDrawControls(item, data, draft) {
  const box = document.createElement('fieldset');
  const title = document.createElement('legend');
  title.textContent = '《' + item.name + '》の能力';
  box.append(title);
  if (data.awaitingDraw) {
    const draw = document.createElement('button');
    draw.textContent = '引いたカードを記録';
    draw.onclick = () => choose('実際に引いたカード', result =>
      requestRuling(item.abilityId, null, null, {drawn: result.card[0]}));
    box.append(draw);
    if (data.optionalDraw) {
      box.append(btn('引かない',()=>requestRuling(item.abilityId,null,null,{skip:true})));
    }
  } else {
    addSingleDiscardControls(box,item,data,draft,true);
    const skip = document.createElement('button');
    skip.textContent = '捨てない';
    skip.onclick = () => requestRuling(item.abilityId, null, null, {skip: true});
    box.append(skip);
  }
  resolutionActions.append(box);
}
function addDrawDiscardControls(item, data, draft) {
  const box = document.createElement('fieldset');
  const title = document.createElement('legend');
  title.textContent = '《' + item.name + '》［個体 ' + item.sourceEntryId + '］';
  box.append(title);
  if (data.awaitingDiscard) {
    addSingleDiscardControls(box,item,data,draft,false);
  } else {
    const selectDraw = document.createElement('button');
    selectDraw.textContent = '引いたカードを選ぶ';
    selectDraw.onclick = () => choose('実際に引いたカード', result =>
      requestRuling(item.abilityId, null, null, {drawn: result.card[0]}));
    const skip = document.createElement('button');
    skip.textContent = '引かない';
    skip.onclick = () => requestRuling(item.abilityId, null, null, {skip: true});
    box.append(selectDraw, skip);
  }
  resolutionActions.append(box);
}
function addBattleControls(item, targets) {
  const box = document.createElement('fieldset');
  const title = document.createElement('legend');
  title.textContent = '《' + item.name + '》の効果でバトル';
  box.append(title);
  const target = document.createElement('select');
  target.setAttribute('aria-label', 'バトルする相手');
  target.append(new Option('相手クリーチャーを選択', ''));
  for (const card of targets) target.append(new Option(card.name + '［個体 ' + card.id + '］', card.id));
  box.append(target);
  const powers = ['出たクリーチャーの現在のパワー', '相手クリーチャーの現在のパワー'].map(label => {
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '1';
    input.setAttribute('aria-label', label);
    input.placeholder = label;
    box.append(input);
    return input;
  });
  const winConditions = ['出たクリーチャー', '相手クリーチャー'].map(label => {
    const select=document.createElement('select');
    select.append(new Option('カード本文に従う',''),new Option('適用される','yes'),new Option('適用されない','no'));
    box.append(field(label+'の「すべてのバトルに勝つ」効果',select));
    return select;
  });
  const rule = document.createElement('label');
  const standard = document.createElement('input');
  standard.type = 'checkbox';
  rule.append(standard, '未対応の破壊置換・バトル前後の特殊処理が適用されない');
  const run = document.createElement('button');
  run.textContent = 'バトルを実行';
  run.disabled = true;
  box.oninput = () => {
    run.disabled = !(target.value && standard.checked &&
      powers.every(input => Number.isInteger(input.valueAsNumber) && input.valueAsNumber > 0));
  };
  run.onclick = () => requestRuling(item.abilityId, { target: target.value,
    sourcePower: powers[0].valueAsNumber, targetPower: powers[1].valueAsNumber, standard: standard.checked,
    sourceWins:winConditions[0].value?winConditions[0].value==='yes':null,
    targetWins:winConditions[1].value?winConditions[1].value==='yes':null });
  const skip = document.createElement('button');
  skip.textContent = 'バトルしない';
  skip.onclick = () => requestRuling(item.abilityId, {skip: true});
  const hold = document.createElement('button');
  hold.textContent = '置換・特殊処理の確認が必要';
  hold.onclick = () => requestRuling(item.abilityId, {standard: false});
  box.append(rule, run, skip, hold);
  resolutionActions.append(box);
}
submit.onclick = () => requestRuling();
