(() => {
  const params = new URLSearchParams(window.location.search);
  const roomCode = params.get('code') || '4082';

  const modRoomBadge = document.getElementById('modRoomBadge');
  const modConnBadge = document.getElementById('modConnBadge');
  const btnVersionNew = document.getElementById('btnVersionNew');
  const btnVersionOld = document.getElementById('btnVersionOld');
  const btnLayoutU = document.getElementById('btnLayoutU');
  const btnLayoutSquare = document.getElementById('btnLayoutSquare');
  const layoutCounters = document.getElementById('layoutCounters');

  const modSideTop = document.getElementById('modSideTop');
  const modSideLeft = document.getElementById('modSideLeft');
  const modSideRight = document.getElementById('modSideRight');
  const modSideBottom = document.getElementById('modSideBottom');
  const modAlive = document.getElementById('modAlive');
  const modOut = document.getElementById('modOut');
  const modHint = document.getElementById('modHint');
  const btnCancelSwap = document.getElementById('btnCancelSwap');

  const seatDialog = document.getElementById('seatDialog');
  const seatDialogTitle = document.getElementById('seatDialogTitle');
  const btnToggleAlive = document.getElementById('btnToggleAlive');
  const btnMoreOptions = document.getElementById('btnMoreOptions');
  const moreOptionsPanel = document.getElementById('moreOptionsPanel');
  const seatRoleGrid = document.getElementById('seatRoleGrid');
  const btnEditName = document.getElementById('btnEditName');
  const btnStartSwap = document.getElementById('btnStartSwap');
  const btnRemoveSeat = document.getElementById('btnRemoveSeat');

  const editNameDialog = document.getElementById('editNameDialog');
  const editNameForm = document.getElementById('editNameForm');
  const editPlayerNameInput = document.getElementById('editPlayerNameInput');

  const addPlayerDialog = document.getElementById('addPlayerDialog');
  const addPlayerForm = document.getElementById('addPlayerForm');
  const newPlayerName = document.getElementById('newPlayerName');
  const newPlayerRole = document.getElementById('newPlayerRole');
  const saveToRosterCheck = document.getElementById('saveToRosterCheck');

  const rosterDialog = document.getElementById('rosterDialog');
  const addRosterForm = document.getElementById('addRosterForm');
  const rosterNewName = document.getElementById('rosterNewName');
  const rosterListEl = document.getElementById('rosterList');

  const resetDialog = document.getElementById('resetDialog');
  const versionDialog = document.getElementById('versionDialog');
  const versionDialogMsg = document.getElementById('versionDialogMsg');
  const btnConfirmVersionSwitch = document.getElementById('btnConfirmVersionSwitch');
  let pendingVersion = null;

  const ROLE_LABELS = {
    villager: 'Villager',
    mafia: 'Mafia',
    nurse: 'Nurse',
    leader: 'Village Leader',
    sniper: 'Sniper',
  };

  function formatPlayerName(name) {
    return String(name || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  }

  let state = null;
  let roster = [];
  let selectedSeatIndex = null;
  let swapSourceIndex = null;
  let dragState = null;

  function moveSeat(fromIndex, toIndex) {
    const seats = (state?.seats || []).slice();
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= seats.length ||
      toIndex >= seats.length
    ) {
      return;
    }
    const [moved] = seats.splice(fromIndex, 1);
    seats.splice(toIndex, 0, moved);
    pushUpdate({ seats });
  }

  function attachDragHandlers(card, index) {
    card.dataset.seatIndex = String(index);

    card.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      dragState = {
        fromIndex: index,
        startX: e.clientX,
        startY: e.clientY,
        active: false,
        ghost: null,
        targetIndex: null,
        sourceCard: card,
      };
    });
  }

  window.addEventListener('pointermove', (e) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;

    if (!dragState.active) {
      if (Math.hypot(dx, dy) < 8) return;
      dragState.active = true;
      dragState.sourceCard.classList.add('is-dragging');

      const ghost = dragState.sourceCard.cloneNode(true);
      ghost.classList.add('drag-ghost');
      ghost.style.width = `${dragState.sourceCard.offsetWidth}px`;
      ghost.style.height = `${dragState.sourceCard.offsetHeight}px`;
      document.body.appendChild(ghost);
      dragState.ghost = ghost;
    }

    if (dragState.ghost) {
      dragState.ghost.style.left = `${e.clientX}px`;
      dragState.ghost.style.top = `${e.clientY}px`;
    }

    document.querySelectorAll('.seat-card.drop-target').forEach((el) => {
      el.classList.remove('drop-target');
    });

    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest('.seat-card[data-seat-index]');
    if (under) {
      const idx = Number(under.dataset.seatIndex);
      if (idx !== dragState.fromIndex) {
        under.classList.add('drop-target');
        dragState.targetIndex = idx;
      } else {
        dragState.targetIndex = null;
      }
    } else {
      dragState.targetIndex = null;
    }
  });

  function finishDrag() {
    if (!dragState) return;
    const current = dragState;
    dragState = null;

    current.sourceCard.classList.remove('is-dragging');
    document.querySelectorAll('.seat-card.drop-target').forEach((el) => {
      el.classList.remove('drop-target');
    });
    if (current.ghost) {
      current.ghost.remove();
    }

    if (current.active) {
      if (current.targetIndex !== null && current.targetIndex !== current.fromIndex) {
        moveSeat(current.fromIndex, current.targetIndex);
      }
    } else {
      handleSeatTap(current.fromIndex);
    }
  }

  window.addEventListener('pointerup', finishDrag);
  window.addEventListener('pointercancel', () => {
    if (!dragState) return;
    dragState.active = false;
    dragState.targetIndex = null;
    finishDrag();
  });

  async function pushUpdate(patch) {
    const res = await fetch('/api/room/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: roomCode, ...patch }),
    });
    if (res.ok) {
      state = await res.json();
      render();
    }
  }

  async function loadRoster() {
    const res = await fetch('/api/roster');
    if (res.ok) {
      const data = await res.json();
      roster = data.roster || [];
      renderRosterList();
    }
  }

  async function saveRoster(nextRoster) {
    const res = await fetch('/api/roster', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roster: nextRoster }),
    });
    if (res.ok) {
      const data = await res.json();
      roster = data.roster || [];
      renderRosterList();
    }
  }

  function splitSeats(seats, layout) {
    const isSquare = layout.type === 'square';
    const leftCount = Number(layout.left ?? 4);
    const bottomCount = Number(layout.bottom ?? 6);
    const rightCount = Number(layout.right ?? 4);
    const topCount = isSquare ? Number(layout.top ?? 0) : 0;

    let cursor = 0;
    const take = (n) => {
      const slice = seats.slice(cursor, cursor + n);
      cursor += slice.length;
      return { items: slice, startIndex: cursor - slice.length };
    };

    const left = take(leftCount);
    const bottom = take(bottomCount);
    const right = take(rightCount);
    const top = take(topCount);

    if (cursor < seats.length) {
      bottom.items = bottom.items.concat(seats.slice(cursor));
    }
    return { left, bottom, right, top };
  }

  const PLAYER_AVATARS = {
    'ali younes': '/avatars/ali-younes.jpg',
  };

  function getInitials(name) {
    return formatPlayerName(name)
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase())
      .join('');
  }

  function createAvatarEl(seat) {
    const formatted = formatPlayerName(seat.name);
    const url = seat.avatar || PLAYER_AVATARS[formatted.toLowerCase()];
    if (url) {
      const img = document.createElement('img');
      img.className = 'seat-avatar';
      img.src = url;
      img.alt = formatted;
      return img;
    }
    const initials = document.createElement('div');
    initials.className = 'seat-avatar seat-initials';
    initials.textContent = getInitials(formatted) || '?';
    return initials;
  }

  function createModSeatCard(seat, index) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'seat-card' + (seat.alive ? '' : ' is-out') + (swapSourceIndex === index ? ' swap-source' : '');

    const avatar = createAvatarEl(seat);

    const name = document.createElement('div');
    name.className = 'seat-name';
    name.textContent = formatPlayerName(seat.name);

    const status = document.createElement('div');
    status.className = 'seat-status';
    status.textContent = seat.alive ? 'ALIVE' : 'ELIMINATED';

    card.appendChild(avatar);
    card.appendChild(name);
    card.appendChild(status);

    if (state?.version === 'new') {
      const roleKey = seat.role || 'villager';
      const badge = document.createElement('span');
      badge.className = `role-badge role-${roleKey}`;
      badge.textContent = ROLE_LABELS[roleKey] || 'Villager';
      card.appendChild(badge);
    }

    attachDragHandlers(card, index);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleSeatTap(index);
      }
    });
    return card;
  }

  function renderCounters(layout) {
    layoutCounters.textContent = '';
    const sides = layout.type === 'square'
      ? [['left', 'Left'], ['bottom', 'Bottom'], ['right', 'Right'], ['top', 'Top']]
      : [['left', 'Left'], ['bottom', 'Bottom'], ['right', 'Right']];

    for (const [key, label] of sides) {
      const chip = document.createElement('div');
      chip.className = 'counter-chip';

      const minus = document.createElement('button');
      minus.type = 'button';
      minus.textContent = '−';
      minus.addEventListener('click', () => {
        const next = Math.max(0, Number(layout[key] || 0) - 1);
        pushUpdate({ layout: { ...layout, [key]: next } });
      });

      const txt = document.createElement('span');
      txt.textContent = `${label}: ${layout[key] ?? 0}`;

      const plus = document.createElement('button');
      plus.type = 'button';
      plus.textContent = '+';
      plus.addEventListener('click', () => {
        const next = Math.min(12, Number(layout[key] || 0) + 1);
        pushUpdate({ layout: { ...layout, [key]: next } });
      });

      chip.appendChild(minus);
      chip.appendChild(txt);
      chip.appendChild(plus);
      layoutCounters.appendChild(chip);
    }
  }

  function render() {
    if (!state) return;
    modRoomBadge.textContent = `Room #${state.code}`;

    const isNew = state.version === 'new';
    btnVersionNew.classList.toggle('active', isNew);
    btnVersionOld.classList.toggle('active', !isNew);

    const isSquare = state.layout?.type === 'square';
    btnLayoutU.classList.toggle('active', !isSquare);
    btnLayoutSquare.classList.toggle('active', isSquare);

    renderCounters(state.layout || { type: 'u-shape', left: 4, bottom: 6, right: 4, top: 4 });

    const seats = state.seats || [];
    const aliveCount = seats.filter((s) => s.alive).length;
    modAlive.textContent = String(aliveCount);
    modOut.textContent = String(seats.length - aliveCount);

    if (swapSourceIndex !== null) {
      const src = seats[swapSourceIndex];
      modHint.textContent = `Tap another seat to swap with ${src ? src.name : 'player'}…`;
      btnCancelSwap.hidden = false;
    } else {
      modHint.textContent = 'Tap a seat to Eliminate, Revive, Change Role, or Swap';
      btnCancelSwap.hidden = true;
    }

    const { left, bottom, right, top } = splitSeats(seats, state.layout || {});
    modSideLeft.textContent = '';
    modSideBottom.textContent = '';
    modSideRight.textContent = '';
    modSideTop.textContent = '';

    left.items.forEach((s, i) => modSideLeft.appendChild(createModSeatCard(s, left.startIndex + i)));
    bottom.items.forEach((s, i) => modSideBottom.appendChild(createModSeatCard(s, bottom.startIndex + i)));
    right.items.forEach((s, i) => modSideRight.appendChild(createModSeatCard(s, right.startIndex + i)));
    top.items.forEach((s, i) => modSideTop.appendChild(createModSeatCard(s, top.startIndex + i)));
  }

  function handleSeatTap(index) {
    const seats = state.seats || [];
    if (swapSourceIndex !== null) {
      if (swapSourceIndex !== index) {
        const nextSeats = seats.slice();
        const tmp = nextSeats[swapSourceIndex];
        nextSeats[swapSourceIndex] = nextSeats[index];
        nextSeats[index] = tmp;
        swapSourceIndex = null;
        pushUpdate({ seats: nextSeats });
      } else {
        swapSourceIndex = null;
        render();
      }
      return;
    }

    selectedSeatIndex = index;
    const seat = seats[index];
    if (!seat) return;

    seatDialogTitle.textContent = seat.name;
    btnToggleAlive.textContent = seat.alive ? 'Eliminate' : 'Revive';
    btnToggleAlive.className = seat.alive ? 'danger' : 'success';

    moreOptionsPanel.hidden = true;
    btnMoreOptions.setAttribute('aria-expanded', 'false');
    btnMoreOptions.textContent = 'More Options ▾';

    seatRoleGrid.querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('primary', btn.dataset.role === seat.role);
    });

    seatDialog.showModal();
  }

  btnMoreOptions.addEventListener('click', () => {
    const opening = moreOptionsPanel.hidden;
    moreOptionsPanel.hidden = !opening;
    btnMoreOptions.setAttribute('aria-expanded', String(opening));
    btnMoreOptions.textContent = opening ? 'Less Options ▴' : 'More Options ▾';
  });

  // Seat dialog actions
  btnToggleAlive.addEventListener('click', () => {
    const seats = state.seats.map((s, idx) => {
      if (idx !== selectedSeatIndex) return s;
      return {
        ...s,
        alive: !s.alive,
        eliminatedAt: s.alive ? Date.now() : null,
      };
    });
    const target = seats[selectedSeatIndex];
    const lastEvent = {
      playerName: target.name,
      action: target.alive ? 'revive' : 'eliminate',
      role: target.role,
      timestamp: Date.now(),
    };
    seatDialog.close();
    pushUpdate({ seats, lastEvent });
  });

  seatRoleGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-role]');
    if (!btn) return;
    const role = btn.dataset.role;
    const seats = state.seats.map((s, idx) => (idx === selectedSeatIndex ? { ...s, role } : s));
    seatDialog.close();
    pushUpdate({ seats });
  });

  btnEditName.addEventListener('click', () => {
    const seat = (state?.seats || [])[selectedSeatIndex];
    if (!seat) return;
    editPlayerNameInput.value = formatPlayerName(seat.name);
    seatDialog.close();
    editNameDialog.showModal();
    editPlayerNameInput.focus();
    editPlayerNameInput.select();
  });

  editNameForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const updatedName = formatPlayerName(editPlayerNameInput.value);
    if (!updatedName || selectedSeatIndex === null) return;
    const targetSeat = (state?.seats || [])[selectedSeatIndex];
    if (!targetSeat) return;

    const seats = state.seats.map((s, idx) =>
      idx === selectedSeatIndex ? { ...s, name: updatedName } : s
    );
    editNameDialog.close();
    await pushUpdate({ seats });

    // Also update saved roster if this player is in it
    await loadRoster();
    if (roster.some((r) => r.id === targetSeat.id)) {
      await saveRoster(roster.map((r) => (r.id === targetSeat.id ? { ...r, name: updatedName } : r)));
    }
  });

  btnStartSwap.addEventListener('click', () => {
    swapSourceIndex = selectedSeatIndex;
    seatDialog.close();
    render();
  });

  btnCancelSwap.addEventListener('click', () => {
    swapSourceIndex = null;
    render();
  });

  btnRemoveSeat.addEventListener('click', () => {
    const seats = state.seats.filter((_, idx) => idx !== selectedSeatIndex);
    seatDialog.close();
    pushUpdate({ seats });
  });

  // Top controls
  function requestVersionSwitch(nextVersion) {
    if (!state || state.version === nextVersion) return;
    pendingVersion = nextVersion;
    const label = nextVersion === 'new' ? 'New Version (Reveal Roles)' : 'Old Version (Hidden Roles)';
    versionDialogMsg.textContent = `Are you sure you want to restart the game and switch to ${label}? Everything will be reset.`;
    versionDialog.showModal();
  }

  btnVersionNew.addEventListener('click', () => requestVersionSwitch('new'));
  btnVersionOld.addEventListener('click', () => requestVersionSwitch('old'));

  btnConfirmVersionSwitch.addEventListener('click', () => {
    if (!pendingVersion || !state) return;
    const nextSeats = (state.seats || []).map((s) => ({
      ...s,
      alive: true,
      eliminatedAt: null,
    }));
    const targetVersion = pendingVersion;
    pendingVersion = null;
    versionDialog.close();
    pushUpdate({
      version: targetVersion,
      seats: nextSeats,
      lastEvent: null,
    });
  });
  btnLayoutU.addEventListener('click', () => {
    pushUpdate({ layout: { ...state.layout, type: 'u-shape' } });
  });
  btnLayoutSquare.addEventListener('click', () => {
    const lay = state.layout || {};
    pushUpdate({
      layout: {
        type: 'square',
        left: lay.left ?? 4,
        bottom: lay.bottom ?? 4,
        right: lay.right ?? 4,
        top: lay.top || 2,
      },
    });
  });

  // Add player on the spot
  document.getElementById('btnAddPlayer').addEventListener('click', () => {
    newPlayerName.value = '';
    addPlayerDialog.showModal();
    newPlayerName.focus();
  });

  addPlayerForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = formatPlayerName(newPlayerName.value);
    if (!name) return;
    const id = `p_${Date.now()}`;
    const newSeat = {
      id,
      name,
      role: newPlayerRole.value,
      alive: true,
      eliminatedAt: null,
    };
    const seats = [...(state.seats || []), newSeat];
    addPlayerDialog.close();
    pushUpdate({
      seats,
      syncRoster: saveToRosterCheck.checked,
      newPlayer: { id, name },
    });
  });

  // Saved Roster dialog
  function renderRosterList() {
    const activeIds = new Set((state?.seats || []).map((s) => s.id));
    rosterListEl.textContent = '';
    for (const player of roster) {
      const row = document.createElement('div');
      row.className = 'roster-item';

      const label = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = player.id;
      cb.checked = activeIds.has(player.id);

      const span = document.createElement('span');
      span.textContent = formatPlayerName(player.name);

      label.appendChild(cb);
      label.appendChild(span);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'danger';
      delBtn.style.padding = '0.25rem 0.55rem';
      delBtn.style.fontSize = '0.75rem';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => {
        saveRoster(roster.filter((r) => r.id !== player.id));
      });

      row.appendChild(label);
      row.appendChild(delBtn);
      rosterListEl.appendChild(row);
    }
  }

  document.getElementById('btnRoster').addEventListener('click', async () => {
    await loadRoster();
    rosterDialog.showModal();
  });

  addRosterForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = formatPlayerName(rosterNewName.value);
    if (!name) return;
    const next = [...roster, { id: `p_${Date.now()}`, name }];
    rosterNewName.value = '';
    await saveRoster(next);
  });

  document.getElementById('btnApplyRoster').addEventListener('click', () => {
    const checkedIds = new Set(
      Array.from(rosterListEl.querySelectorAll('input[type="checkbox"]:checked')).map((c) => c.value)
    );
    const existingById = new Map((state.seats || []).map((s) => [s.id, s]));
    const nextSeats = [];
    for (const r of roster) {
      if (!checkedIds.has(r.id)) continue;
      if (existingById.has(r.id)) {
        nextSeats.push(existingById.get(r.id));
      } else {
        nextSeats.push({ id: r.id, name: r.name, role: 'villager', alive: true, eliminatedAt: null });
      }
    }
    rosterDialog.close();
    pushUpdate({ seats: nextSeats });
  });

  function buildShuffledRoles(count) {
    const roles = [];
    const mafiaCount = Math.min(3, Math.max(1, Math.floor(count / 4)));
    for (let i = 0; i < mafiaCount; i++) roles.push('mafia');
    if (count >= 4) roles.push('nurse');
    if (count >= 5) roles.push('leader');
    if (count >= 6) roles.push('sniper');
    while (roles.length < count) roles.push('villager');
    for (let i = roles.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [roles[i], roles[j]] = [roles[j], roles[i]];
    }
    return roles;
  }

  document.getElementById('btnDealRoles').addEventListener('click', () => {
    const seats = state.seats || [];
    const roles = buildShuffledRoles(seats.length);
    const nextSeats = seats.map((s, idx) => ({
      ...s,
      role: roles[idx],
      alive: true,
      eliminatedAt: null,
    }));
    rosterDialog.close();
    pushUpdate({ seats: nextSeats, lastEvent: null });
  });

  // Reset dialog
  document.getElementById('btnReset').addEventListener('click', () => resetDialog.showModal());

  document.getElementById('btnReviveAll').addEventListener('click', () => {
    const nextSeats = (state.seats || []).map((s) => ({ ...s, alive: true, eliminatedAt: null }));
    resetDialog.close();
    pushUpdate({ seats: nextSeats, lastEvent: null });
  });

  document.getElementById('btnReviveAndShuffle').addEventListener('click', () => {
    const seats = state.seats || [];
    const roles = buildShuffledRoles(seats.length);
    const nextSeats = seats.map((s, idx) => ({
      ...s,
      role: roles[idx],
      alive: true,
      eliminatedAt: null,
    }));
    resetDialog.close();
    pushUpdate({ seats: nextSeats, lastEvent: null });
  });

  // Close buttons for dialogs
  document.querySelectorAll('button[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.close)?.close();
    });
  });

  // SSE subscription
  function setOnline(online) {
    modConnBadge.textContent = online ? 'TV LIVE' : 'OFFLINE';
    modConnBadge.className = 'pill ' + (online ? 'live' : 'offline');
  }

  const es = new EventSource(`/api/events?code=${encodeURIComponent(roomCode)}&view=mod`);
  es.addEventListener('state', (e) => {
    setOnline(true);
    state = JSON.parse(e.data);
    render();
  });
  es.onerror = () => setOnline(false);
})();
