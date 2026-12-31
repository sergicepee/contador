'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

type Person = { id: string; room: string; name: string; a: number; b: number; c: number; d?: number; vomits?: number; updated_at: string };
type Room = { code: string; owner_id: string };
type SavedSession = { room: string; personId: string; name: string };
type CounterField = 'a' | 'b' | 'c' | 'd' | 'vomits';
const counterFields: CounterField[] = ['a', 'b', 'c', 'd', 'vomits'];
const categories = [
  { field: 'a', label: 'Cubatas' },
  { field: 'b', label: 'Chupitos' },
  { field: 'c', label: 'Cervezas' },
  { field: 'd', label: 'Vinos' },
] as const;
type RankingField = 'global' | (typeof categories)[number]['field'];
const ownerStorageKey = 'contador-compartido-owner-id';
const sessionStorageKey = 'contador-compartido-session';
const roomCodeCharacters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
let supabase: SupabaseClient | null = null;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (url && key) supabase = createClient(url, key);

function createRoomCode() {
  const randomValues = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(randomValues, value => roomCodeCharacters[value % roomCodeCharacters.length]).join('');
}

function getOwnerId() {
  let id = localStorage.getItem(ownerStorageKey);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(ownerStorageKey, id);
  }
  return id;
}

function saveSession(session: SavedSession) {
  localStorage.setItem(sessionStorageKey, JSON.stringify(session));
}

function pointsFor(person: Person) {
  return (person.a ?? 0) * 5 + (person.b ?? 0) * 3 + (person.c ?? 0) + (person.d ?? 0) * 2 - (person.vomits ?? 0) * 10;
}

function rankingValue(person: Person, field: RankingField) {
  return field === 'global' ? pointsFor(person) : person[field] ?? 0;
}

function isRankingField(value: string): value is RankingField {
  return value === 'global' || categories.some(category => category.field === value);
}

export default function Home() {
  const [room, setRoom] = useState('');
  const [name, setName] = useState('');
  const [joined, setJoined] = useState(false);
  const [restoring, setRestoring] = useState(!!supabase);
  const [people, setPeople] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [busyPersonId, setBusyPersonId] = useState('');
  const [error, setError] = useState('');
  const [myId, setMyId] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [roomInfo, setRoomInfo] = useState<Room | null>(null);
  const [copied, setCopied] = useState(false);
  const [rankingField, setRankingField] = useState<RankingField>('global');
  const leavingRef = useRef(false);
  const peopleRef = useRef<Person[]>([]);
  const counterWriteQueuesRef = useRef(new Map<string, Promise<void>>());
  const pendingCounterWritesRef = useRef(new Map<string, number>());
  const counterWriteVersionsRef = useRef(new Map<string, number>());
  const ready = !!supabase;
  const cleanRoom = room.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
  const globalRanking = useMemo(() => [...people].sort((x, y) => pointsFor(y) - pointsFor(x)), [people]);
  const selectedRanking = useMemo(
    () => [...people].sort((x, y) => rankingValue(y, rankingField) - rankingValue(x, rankingField)),
    [people, rankingField],
  );
  const isOwner = !!roomInfo && roomInfo.owner_id === ownerId;
  const me = people.find(person => person.id === myId);

  function setRoomPeople(nextPeople: Person[]) {
    peopleRef.current = nextPeople;
    setPeople(nextPeople);
  }

  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      const savedOwnerId = localStorage.getItem(ownerStorageKey) || '';
      if (active) setOwnerId(savedOwnerId);
      if (!supabase) {
        if (active) setRestoring(false);
        return;
      }

      const rawSession = localStorage.getItem(sessionStorageKey);
      if (!rawSession) {
        if (active) setRestoring(false);
        return;
      }

      let savedSession: SavedSession;
      try {
        const parsed = JSON.parse(rawSession) as Partial<SavedSession>;
        if (typeof parsed.room !== 'string' || typeof parsed.personId !== 'string' || typeof parsed.name !== 'string') {
          throw new Error('La sesión guardada no es válida.');
        }
        savedSession = { room: parsed.room, personId: parsed.personId, name: parsed.name };
      } catch {
        localStorage.removeItem(sessionStorageKey);
        if (active) {
          setError('La sesión guardada no era válida. Puedes volver a entrar en la sala.');
          setRestoring(false);
        }
        return;
      }

      if (active) {
        setRoom(savedSession.room);
        setName(savedSession.name);
      }
      try {
        const db = supabase;
        const [personResult, roomResult] = await Promise.all([
          db.from('counter_people').select('*').eq('id', savedSession.personId).eq('room', savedSession.room).maybeSingle(),
          db.from('counter_rooms').select('code, owner_id').eq('code', savedSession.room).maybeSingle(),
        ]);
        if (personResult.error) throw personResult.error;
        if (roomResult.error) throw roomResult.error;
        if (!personResult.data || !roomResult.data) {
          localStorage.removeItem(sessionStorageKey);
          if (active) setError('La sesión anterior ya no está activa. Puedes volver a entrar en la sala.');
          return;
        }
        if (active) {
          setRoomInfo(roomResult.data);
          setMyId(personResult.data.id);
          setJoined(true);
        }
      } catch (restoreError) {
        if (active) setError(restoreError instanceof Error ? restoreError.message : 'No se pudo reanudar la sala.');
      } finally {
        if (active) setRestoring(false);
      }
    };

    void restoreSession();
    return () => { active = false; };
  }, []);

  async function join() {
    if (!supabase) { setError('Faltan las variables de Supabase. Consulta el README.'); return; }
    if (!cleanRoom || !name.trim()) { setError('Escribe un código de sala y tu nombre.'); return; }
    setBusy(true);
    setError('');
    try {
      const { data: roomData, error: roomError } = await supabase.from('counter_rooms').select('code, owner_id').eq('code', cleanRoom).maybeSingle();
      if (roomError) throw roomError;
      if (!roomData) { setError('No existe esa sala. Comprueba el código o crea una sala nueva.'); return; }
      const displayName = name.trim().slice(0, 24);
      const { data, error: joinError } = await supabase.from('counter_people').upsert(
        { room: cleanRoom, name: displayName },
        { onConflict: 'room,name' },
      ).select().single();
      if (joinError) throw joinError;
      saveSession({ room: cleanRoom, personId: data.id, name: displayName });
      setMyId(data.id);
      setRoomInfo(roomData);
      setOwnerId(localStorage.getItem(ownerStorageKey) || '');
      setRoom(cleanRoom);
      setName(displayName);
      setJoined(true);
    } catch (joinError) {
      setError(joinError instanceof Error ? joinError.message : 'No se pudo entrar en la sala.');
    } finally {
      setBusy(false);
    }
  }

  async function createRoom() {
    if (!supabase) { setError('Faltan las variables de Supabase. Consulta el README.'); return; }
    if (!name.trim()) { setError('Escribe tu nombre para crear la sala.'); return; }
    setBusy(true);
    setError('');
    try {
      const newOwnerId = getOwnerId();
      let createdRoom: Room | null = null;
      for (let attempt = 0; attempt < 5 && !createdRoom; attempt++) {
        const code = createRoomCode();
        const { data, error: createError } = await supabase.from('counter_rooms')
          .insert({ code, owner_id: newOwnerId })
          .select('code, owner_id')
          .single();
        if (!createError) {
          createdRoom = data;
        } else if (createError.code !== '23505') {
          throw createError;
        }
      }
      if (!createdRoom) throw new Error('No se pudo generar un código único. Inténtalo de nuevo.');
      const displayName = name.trim().slice(0, 24);
      const { data, error: joinError } = await supabase.from('counter_people').upsert(
        { room: createdRoom.code, name: displayName },
        { onConflict: 'room,name' },
      ).select().single();
      if (joinError) throw joinError;
      saveSession({ room: createdRoom.code, personId: data.id, name: displayName });
      setOwnerId(newOwnerId);
      setRoomInfo(createdRoom);
      setRoom(createdRoom.code);
      setMyId(data.id);
      setJoined(true);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'No se pudo crear la sala.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!joined || !supabase) return;
    let active = true;
    const db = supabase;
    const load = async () => {
      const { data, error: loadError } = await db.from('counter_people').select('*').eq('room', cleanRoom).order('name');
      if (loadError) {
        if (active) setError(loadError.message);
        return;
      }
      if (!active) return;
      const serverPeople = data || [];
      const nextPeople = serverPeople.map(serverPerson => {
        const currentPerson = peopleRef.current.find(person => person.id === serverPerson.id);
        if (!currentPerson) return serverPerson;
        const mergedPerson = { ...serverPerson };
        for (const field of counterFields) {
          if (pendingCounterWritesRef.current.has(`${serverPerson.id}:${field}`)) {
            mergedPerson[field] = currentPerson[field] ?? 0;
          }
        }
        return mergedPerson;
      });
      setRoomPeople(nextPeople);
      if (myId && !leavingRef.current && !nextPeople.some(person => person.id === myId)) {
        localStorage.removeItem(sessionStorageKey);
        setJoined(false);
        setMyId('');
        setRoomInfo(null);
        setError('Te han quitado de la sala.');
      }
    };
    void load();
    const channel = db.channel('room-' + cleanRoom)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'counter_people', filter: `room=eq.${cleanRoom}` }, load)
      .subscribe();
    return () => { active = false; db.removeChannel(channel); };
  }, [joined, cleanRoom, myId]);

  async function change(field: CounterField, delta: number) {
    const db = supabase;
    if (!db || !myId) return;
    const currentPerson = peopleRef.current.find(person => person.id === myId);
    if (!currentPerson) return;
    const next = Math.max(0, (currentPerson[field] ?? 0) + delta);
    setError('');
    setRoomPeople(peopleRef.current.map(person => person.id === myId ? { ...person, [field]: next } : person));

    const writeKey = `${myId}:${field}`;
    const writeVersion = (counterWriteVersionsRef.current.get(writeKey) || 0) + 1;
    counterWriteVersionsRef.current.set(writeKey, writeVersion);
    pendingCounterWritesRef.current.set(writeKey, (pendingCounterWritesRef.current.get(writeKey) || 0) + 1);

    const previousWrite = counterWriteQueuesRef.current.get(writeKey) || Promise.resolve();
    const currentWrite = previousWrite.catch(() => undefined).then(async () => {
      try {
        const { error: updateError } = await db.from('counter_people')
          .update({ [field]: next, updated_at: new Date().toISOString() })
          .eq('id', myId)
          .eq('room', cleanRoom)
          .select('*')
          .single();
        if (updateError) setError(updateError.message);
      } catch (updateError) {
        setError(updateError instanceof Error ? updateError.message : 'No se pudo actualizar el contador.');
      }
    });
    counterWriteQueuesRef.current.set(writeKey, currentWrite);

    void currentWrite.then(async () => {
      const pendingWrites = (pendingCounterWritesRef.current.get(writeKey) || 1) - 1;
      if (pendingWrites > 0) {
        pendingCounterWritesRef.current.set(writeKey, pendingWrites);
        return;
      }

      pendingCounterWritesRef.current.delete(writeKey);
      counterWriteQueuesRef.current.delete(writeKey);
      try {
        const { data, error: refreshError } = await db.from('counter_people')
          .select('*')
          .eq('id', myId)
          .eq('room', cleanRoom)
          .maybeSingle();
        if (refreshError) {
          setError(refreshError.message);
        } else if (data && counterWriteVersionsRef.current.get(writeKey) === writeVersion) {
          setRoomPeople(peopleRef.current.map(person => person.id === myId ? { ...person, [field]: data[field], updated_at: data.updated_at } : person));
        }
      } catch (refreshError) {
        setError(refreshError instanceof Error ? refreshError.message : 'No se pudo confirmar el contador.');
      }
    });
  }

  async function leave() {
    if (!supabase || !myId) return;
    leavingRef.current = true;
    setBusy(true);
    setError('');
    try {
      const { error: leaveError } = await supabase.from('counter_people').delete().eq('id', myId).eq('room', cleanRoom);
      if (leaveError) {
        setError(leaveError.message);
      } else {
        localStorage.removeItem(sessionStorageKey);
        setJoined(false);
        setRoomPeople([]);
        setMyId('');
        setRoomInfo(null);
      }
    } catch (leaveError) {
      setError(leaveError instanceof Error ? leaveError.message : 'No se pudo salir de la sala.');
    } finally {
      leavingRef.current = false;
      setBusy(false);
    }
  }

  async function kick(person: Person) {
    if (!supabase || !isOwner || person.id === myId) return;
    setBusyPersonId(person.id);
    setError('');
    const { error: kickError } = await supabase.from('counter_people').delete().eq('id', person.id).eq('room', cleanRoom);
    if (kickError) setError(kickError.message);
    setBusyPersonId('');
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(cleanRoom);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('No se pudo copiar el código. Puedes seleccionarlo y copiarlo manualmente.');
    }
  }

  return <main className="app-shell">
    <header className="topbar">
      <a className="brand" href="/" aria-label="El contador del LAB, inicio">
        <span>El Contador del</span><span className="brand-accent">LAB</span>
      </a>
    </header>

    {error && <div className="error" role="alert">{error}</div>}

    {restoring ? <section className="restore-state"><span className="loader" /><p>Reanudando tu sala...</p></section> : !joined ? <div className="welcome-layout">
      <section className="entry-card">
        <label htmlFor="display-name">Tu nombre</label>
        <input id="display-name" value={name} onChange={event => setName(event.target.value)} placeholder="Ej. Alex" maxLength={24} autoComplete="name" />
        <button className="primary" disabled={busy || !ready} onClick={createRoom}>{busy ? 'Creando sala…' : 'Crear una sala nueva'}<span>→</span></button>
        <div className="join-divider"><span>O únete con un código</span></div>
        <label htmlFor="room-code">Código de sala</label>
        <div className="code-entry">
          <input id="room-code" value={room} onChange={event => setRoom(event.target.value.toUpperCase())} placeholder="Ej. A7K9Q2" maxLength={12} autoCapitalize="characters" />
          <button className="secondary" disabled={busy || !ready} onClick={join}>{busy ? 'Entrando…' : 'Entrar'}</button>
        </div>
        {!ready && <small className="hint">Configura Supabase para activar la sincronización compartida.</small>}
      </section>
    </div> : <>
      <section className="room-actions">
        <div className="invite-code"><span>CÓDIGO DE SALA</span><strong>{cleanRoom}</strong></div>
        <button className="button-secondary" aria-label="Copiar código de sala" onClick={copyCode}>{copied ? '✓' : 'Copiar'}</button>
        <button className="button-text" aria-label="Salir de la sala" disabled={busy} onClick={leave}>Salir</button>
      </section>

      <section className="card counters-card" id="contadores">
          <div className="section-heading">
            <div><span className="eyebrow">TU ACTIVIDAD</span><h2>{me?.name || name}</h2></div>
            <span className="you-badge">TU CUENTA</span>
          </div>
          <div className="counter-grid">{categories.map(category => <article className="counter-tile" key={category.field}>
            <span className="counter-label">{category.label}</span>
            <strong>{me?.[category.field] ?? 0}</strong>
            <div className="counter-controls">
              <button aria-label={'Restar ' + category.label} onClick={() => change(category.field, -1)}>−</button>
              <button aria-label={'Sumar ' + category.label} onClick={() => change(category.field, 1)}>+</button>
            </div>
          </article>)}
          <article className="counter-tile vomit-tile">
            <div className="vomit-heading"><span className="counter-label">Vomitar</span><small>−10 puntos</small></div>
            <strong>{me?.vomits ?? 0}</strong>
            <div className="counter-controls vomit-controls">
              <button aria-label="Deshacer un vómito" onClick={() => change('vomits', -1)}>−</button>
              <button aria-label="Registrar vómito; resta 10 puntos" onClick={() => change('vomits', 1)}>Vomitar</button>
            </div>
          </article>
          </div>
      </section>

      <section className="dashboard-grid">
        <section className="card leaderboard" id="top-3">
          <div className="section-heading leaderboard-heading">
            <div><span className="eyebrow">LOS QUE MÁS SUMAN</span><h2>Top 3</h2></div>
            <span className="member-count">PUNTOS</span>
          </div>
          {globalRanking.length === 0 ? <p className="empty">Todavía no hay participantes.</p> : <div className="member-list">{globalRanking.slice(0, 3).map((person, index) => <div className={'member-row ' + (person.id === myId ? 'self' : '')} key={person.id}>
            <span className={'rank ' + (index === 0 ? 'top-rank' : '')}>{String(index + 1).padStart(2, '0')}</span>
            <span className="member-avatar">{person.name.slice(0, 1).toUpperCase()}</span>
            <div className="member-info"><strong>{person.name}{person.id === myId ? ' (tú)' : ''}</strong><small>{person.a} cub. · {person.b} chup. · {person.c} cer. · {person.d ?? 0} vinos · {person.vomits ?? 0} vómitos</small></div>
            <strong className="member-total">{pointsFor(person)}<small>pts</small></strong>
          </div>)}</div>}
        </section>

        <section className="card leaderboard" id="clasificacion">
          <div className="section-heading leaderboard-heading">
            <div><span className="eyebrow">TODOS LOS PARTICIPANTES</span><h2>Clasificación</h2></div>
            <span className="member-count">{rankingField === 'global' ? 'PUNTOS' : 'UNIDADES'}</span>
          </div>
          <label className="ranking-label" htmlFor="ranking-select">Ordenar por</label>
          <select
            className="ranking-select"
            id="ranking-select"
            value={rankingField}
            onChange={event => {
              if (isRankingField(event.target.value)) setRankingField(event.target.value);
            }}
          >
            <option value="global">Global (puntos)</option>
            {categories.map(category => <option key={category.field} value={category.field}>{category.label} (unidades)</option>)}
          </select>
          {selectedRanking.length === 0 ? <p className="empty">Todavía no hay participantes.</p> : <div className="member-list">{selectedRanking.map((person, index) => <div className={'member-row ' + (person.id === myId ? 'self' : '')} key={person.id}>
            <span className={'rank ' + (index === 0 ? 'top-rank' : '')}>{String(index + 1).padStart(2, '0')}</span>
            <span className="member-avatar">{person.name.slice(0, 1).toUpperCase()}</span>
            <div className="member-info"><strong>{person.name}{person.id === myId ? ' (tú)' : ''}</strong><small>{person.a} cub. · {person.b} chup. · {person.c} cer. · {person.d ?? 0} vinos · {person.vomits ?? 0} vómitos</small></div>
            <strong className="member-total">{rankingValue(person, rankingField)}<small>{rankingField === 'global' ? 'pts' : 'uds.'}</small></strong>
            {isOwner && person.id !== myId && <button className="kick" disabled={busyPersonId === person.id} onClick={() => kick(person)}>{busyPersonId === person.id ? 'Quitando…' : 'Expulsar'}</button>}
          </div>)}</div>}
        </section>
      </section>
    </>}

  </main>;
}
