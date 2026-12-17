(() => {
  const params = new URLSearchParams(window.location.search);
  const roomCode = params.get('code') || '4082';

  const roomBadge = document.getElementById('roomBadge');
  const connBadge = document.getElementById('connBadge');
  const versionLabel = document.getElementById('versionLabel');
  const aliveCountEl = document.getElementById('aliveCount');
  const outCountEl = document.getElementById('outCount');
  const knownRolesEl = document.getElementById('knownRoles');
  const eventBanner = document.getElementById('eventBanner');

  const sideTop = document.getElementById('sideTop');
  const sideLeft = document.getElementById('sideLeft');
  const sideRight = document.getElementById('sideRight');
  const sideBottom = document.getElementById('sideBottom');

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

  function createSeatCard(seat, version) {
    const card = document.createElement('article');
    card.className = 'seat-card' + (seat.alive ? '' : ' is-out');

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

    if (version === 'new' && !seat.alive && seat.role) {
      const roleBadge = document.createElement('span');
      roleBadge.className = `role-badge role-${seat.role}`;
      roleBadge.textContent = ROLE_LABELS[seat.role] || seat.role;
      card.appendChild(roleBadge);
    }
    return card;
  }

  function splitSeats(seats, layout) {
    const safeLayout = layout || {};
    const isSquare = safeLayout.type === 'square';
    const leftCount = Number(safeLayout.left != null ? safeLayout.left : 4);
    const bottomCount = Number(safeLayout.bottom != null ? safeLayout.bottom : 6);
    const rightCount = Number(safeLayout.right != null ? safeLayout.right : 4);
    const topCount = isSquare ? Number(safeLayout.top != null ? safeLayout.top : 0) : 0;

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

    // If there are extra seats beyond configured counts, append them to bottom
    if (cursor < seats.length) {
      bottom.items = bottom.items.concat(seats.slice(cursor));
    }
    return { left, bottom, right, top };
  }

  function render(room) {
    roomBadge.textContent = `Room #${room.code}`;
    const isNew = room.version === 'new';
    versionLabel.textContent = isNew
      ? 'New Version · Roles Revealed'
      : 'Old Version · Roles Hidden';

    const stats = room.stats || {
      alive: room.seats.filter((s) => s.alive).length,
      out: room.seats.filter((s) => !s.alive).length,
    };

    aliveCountEl.textContent = `${stats.alive} ALIVE`;
    outCountEl.textContent = `${stats.out} OUT`;

    // Known roles summary
    knownRolesEl.textContent = '';
    if (isNew && stats.knownRoles) {
      const kr = stats.knownRoles;
      const lines = [
        `Mafia: ${kr.mafiaFound} Found / ${kr.mafiaLeft} Left`,
      ];
      if (kr.nurseStatus !== 'none') {
        lines.push(`Nurse: ${kr.nurseStatus === 'still_in' ? 'Still In' : 'Out'}`);
      }
      if (kr.leaderStatus !== 'none') {
        lines.push(`Village Leader: ${kr.leaderStatus === 'still_in' ? 'Still In' : 'Out'}`);
      }
      if (kr.sniperStatus !== 'none') {
        lines.push(`Sniper: ${kr.sniperStatus === 'still_in' ? 'Still In' : 'Out'}`);
      }
      for (const text of lines) {
        const div = document.createElement('div');
        div.textContent = text;
        knownRolesEl.appendChild(div);
      }
    } else {
      const note = document.createElement('div');
      note.className = 'known-hidden-note';
      note.textContent = 'Old Version: Eliminated players’ roles stay secret.';
      knownRolesEl.appendChild(note);
    }

    // Event banner
    if (room.lastEvent && room.lastEvent.playerName) {
      const ev = room.lastEvent;
      eventBanner.hidden = false;
      eventBanner.className = 'event-banner' + (ev.action === 'revive' ? ' is-revive' : '');
      const evName = formatPlayerName(ev.playerName);
      if (ev.action === 'revive') {
        eventBanner.textContent = `${evName} is back in play`;
      } else if (isNew && ev.role) {
        eventBanner.textContent = `${evName} was eliminated (${ROLE_LABELS[ev.role] || ev.role})`;
      } else {
        eventBanner.textContent = `${evName} was eliminated`;
      }
    } else {
      eventBanner.hidden = true;
    }

    // Render U-shape or Full Square sides
    const { left, bottom, right, top } = splitSeats(room.seats || [], room.layout || {});
    sideLeft.textContent = '';
    sideBottom.textContent = '';
    sideRight.textContent = '';
    sideTop.textContent = '';

    left.items.forEach((s) => sideLeft.appendChild(createSeatCard(s, room.version)));
    bottom.items.forEach((s) => sideBottom.appendChild(createSeatCard(s, room.version)));
    right.items.forEach((s) => sideRight.appendChild(createSeatCard(s, room.version)));
    top.items.forEach((s) => sideTop.appendChild(createSeatCard(s, room.version)));
  }

  function setOnline(online) {
    connBadge.textContent = online ? 'LIVE' : 'RECONNECTING';
    connBadge.className = 'pill ' + (online ? 'live' : 'offline');
  }

  let lastUpdatedAt = 0;

  function applyRoom(room) {
    if (!room) return;
    if (room.updatedAt && room.updatedAt === lastUpdatedAt) return;
    if (room.updatedAt) lastUpdatedAt = room.updatedAt;
    render(room);
  }

  function fetchRoomOnce() {
    fetch(`/api/room?code=${encodeURIComponent(roomCode)}&view=tv`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        setOnline(true);
        applyRoom(data);
      })
      .catch(() => setOnline(false));
  }

  function connect() {
    fetchRoomOnce();
    // Safety-net poll every 3s for Smart TV browsers that throttle or drop SSE
    setInterval(fetchRoomOnce, 3000);

    if (typeof EventSource !== 'undefined') {
      const es = new EventSource(`/api/events?code=${encodeURIComponent(roomCode)}&view=tv`);
      es.addEventListener('state', (e) => {
        setOnline(true);
        try {
          applyRoom(JSON.parse(e.data));
        } catch (err) {
          console.error(err);
        }
      });
      es.onerror = () => {
        setOnline(false);
      };
    }
  }

  connect();
})();
