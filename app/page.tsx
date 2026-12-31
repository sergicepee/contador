'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

type Person = { id: string; room: string; name: string; a: number; b: number; c: number; d?: number; vomits?: number; updated_at: string };
type Room = { code: string; owner_id: string };
type SavedSession = { room: string; personId: string; name: string };
type CounterField = 'a' | 'b' | 'c' | 'd' | 'vomits';
type CounterDraft = Record<CounterField, string>;
type Moment = { id: string; room: string; person_id: string; person_name: string; event_type: CounterField; image_path: string; created_at: string };
type PhotoPrompt = { field: CounterField; expiresAt: number };
type PhotoCaptureIntent = { kind: 'counter'; prompt: PhotoPrompt } | { kind: 'reply'; moment: Moment };
type MomentCursor = { created_at: string; id: string };
const counterFields: CounterField[] = ['a', 'b', 'c', 'd', 'vomits'];
const momentBucket = 'counter-moments';
const momentImageExtensions: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
};
const maxMomentImageSize = 20 * 1024 * 1024;
const maxCounterValue = 2_147_483_647;
const categories = [
  { field: 'a', label: 'Cubatas' },
  { field: 'b', label: 'Chupitos' },
  { field: 'c', label: 'Cervezas' },
  { field: 'd', label: 'Vinos' },
] as const;
const editableCounters: ReadonlyArray<{ field: CounterField; label: string }> = [
  ...categories,
  { field: 'vomits', label: 'Vómitos' },
];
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

function momentEventLabel(field: CounterField) {
  return field === 'vomits' ? 'Vómito' : categories.find(category => category.field === field)?.label ?? 'Momento';
}

function formatMomentDate(value: string) {
  return new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

function momentCursorKey(room: string, personId: string) {
  return `contador-compartido-moment-cursor:${room}:${personId}`;
}

function momentIsAfterCursor(moment: Moment, cursor: MomentCursor | null) {
  if (!cursor) return true;
  return moment.created_at > cursor.created_at || (moment.created_at === cursor.created_at && moment.id > cursor.id);
}

function parseMomentCursor(value: string | null): MomentCursor | null {
  if (!value) return null;
  const separator = value.lastIndexOf('\n');
  if (separator < 1) return null;
  const created_at = value.slice(0, separator);
  const id = value.slice(separator + 1);
  return created_at && id ? { created_at, id } : null;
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
  const [moments, setMoments] = useState<Moment[]>([]);
  const [incomingMoments, setIncomingMoments] = useState<Moment[]>([]);
  const [incomingMomentIndex, setIncomingMomentIndex] = useState(0);
  const [photoPrompt, setPhotoPrompt] = useState<PhotoPrompt | null>(null);
  const [photoSeconds, setPhotoSeconds] = useState(0);
  const [uploadingMoment, setUploadingMoment] = useState(false);
  const [momentError, setMomentError] = useState('');
  const [momentNotice, setMomentNotice] = useState('');
  const [editingPerson, setEditingPerson] = useState<Person | null>(null);
  const [counterDraft, setCounterDraft] = useState<CounterDraft>({ a: '0', b: '0', c: '0', d: '0', vomits: '0' });
  const [editingError, setEditingError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const leavingRef = useRef(false);
  const peopleRef = useRef<Person[]>([]);
  const photoPromptRef = useRef<PhotoPrompt | null>(null);
  const photoCaptureIntentRef = useRef<PhotoCaptureIntent | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const incomingTouchStartXRef = useRef<number | null>(null);
  const incomingMomentsRef = useRef<Moment[]>([]);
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
  const modalOpen = !!photoPrompt || incomingMoments.length > 0 || !!editingPerson;

  function setRoomPeople(nextPeople: Person[]) {
    peopleRef.current = nextPeople;
    setPeople(nextPeople);
  }

  function closePhotoPrompt() {
    photoPromptRef.current = null;
    if (photoCaptureIntentRef.current?.kind === 'counter') photoCaptureIntentRef.current = null;
    setPhotoPrompt(null);
    setPhotoSeconds(0);
    setMomentError('');
    setMomentNotice('');
  }

  function startPhotoPrompt(field: CounterField) {
    const prompt = { field, expiresAt: Date.now() + 30_000 };
    photoPromptRef.current = prompt;
    setPhotoPrompt(prompt);
    setPhotoSeconds(30);
    setMomentError('');
    setMomentNotice('');
  }

  function dismissIncomingMoments() {
    const newestPending = incomingMoments[0];
    if (newestPending) {
      try {
        localStorage.setItem(
          momentCursorKey(cleanRoom, myId),
          `${newestPending.created_at}\n${newestPending.id}`,
        );
      } catch {
        setError('No se pudo guardar el estado del álbum; algunas fotos podrían volver a aparecer.');
      }
    }
    photoCaptureIntentRef.current = null;
    incomingMomentsRef.current = [];
    setIncomingMoments([]);
    setIncomingMomentIndex(0);
    setMomentError('');
    setMomentNotice('');
  }

  function moveIncomingMoment(direction: number) {
    setIncomingMomentIndex(index => Math.max(0, Math.min(incomingMoments.length - 1, index + direction)));
  }

  function requestCounterPhoto() {
    const prompt = photoPromptRef.current;
    if (!prompt || uploadingMoment) return;
    photoCaptureIntentRef.current = { kind: 'counter', prompt };
    photoInputRef.current?.click();
  }

  function requestReplyPhoto() {
    const moment = incomingMoments[incomingMomentIndex];
    if (!moment || uploadingMoment) return;
    photoCaptureIntentRef.current = { kind: 'reply', moment };
    setMomentError('');
    setMomentNotice('');
    photoInputRef.current?.click();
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

  useEffect(() => {
    if (!photoPrompt || uploadingMoment) return;
    const updateCountdown = () => {
      if (photoPromptRef.current?.expiresAt !== photoPrompt.expiresAt) return;
      const remaining = Math.max(0, Math.ceil((photoPrompt.expiresAt - Date.now()) / 1000));
      setPhotoSeconds(current => current === remaining ? current : remaining);
      if (remaining === 0) closePhotoPrompt();
    };
    updateCountdown();
    const interval = window.setInterval(updateCountdown, 250);
    return () => window.clearInterval(interval);
  }, [photoPrompt, uploadingMoment]);

  useEffect(() => {
    if (!modalOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previousOverflow; };
  }, [modalOpen]);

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
      setMoments([]);
      incomingMomentsRef.current = [];
      setIncomingMoments([]);
      setIncomingMomentIndex(0);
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
      setMoments([]);
      incomingMomentsRef.current = [];
      setIncomingMoments([]);
      setIncomingMomentIndex(0);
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
        setMoments([]);
        incomingMomentsRef.current = [];
        setIncomingMoments([]);
        closePhotoPrompt();
        setMyId('');
        setRoomInfo(null);
        setError('Te han quitado de la sala.');
      }
    };
    const loadMoments = async (forEntry = false) => {
      const { data, error: momentsError } = await db.from('counter_moments')
        .select('*')
        .eq('room', cleanRoom)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
      if (momentsError) {
        if (active) setError('No se pudo cargar el álbum: ' + momentsError.message);
        return;
      }
      if (!active) return;
      const roomMoments = data || [];
      setMoments(roomMoments);
      if (forEntry) {
        const cursor = parseMomentCursor(localStorage.getItem(momentCursorKey(cleanRoom, myId)));
        const unseenMoments = roomMoments.filter(moment => moment.person_id !== myId && momentIsAfterCursor(moment, cursor));
        incomingMomentsRef.current = unseenMoments;
        setIncomingMoments(unseenMoments);
        setIncomingMomentIndex(0);
      }
    };
    void load();
    void loadMoments(true);
    const channel = db.channel('room-' + cleanRoom)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'counter_people', filter: `room=eq.${cleanRoom}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'counter_moments', filter: `room=eq.${cleanRoom}` }, () => loadMoments())
      .subscribe();
    const checkForIncomingMoments = () => {
      if (
        document.visibilityState === 'visible' &&
        !photoPromptRef.current &&
        incomingMomentsRef.current.length === 0
      ) void loadMoments(true);
    };
    document.addEventListener('visibilitychange', checkForIncomingMoments);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', checkForIncomingMoments);
      db.removeChannel(channel);
    };
  }, [joined, cleanRoom, myId]);

  async function change(field: CounterField, delta: number) {
    const db = supabase;
    if (!db || !myId || photoPromptRef.current || editingPerson) return;
    const currentPerson = peopleRef.current.find(person => person.id === myId);
    if (!currentPerson) return;
    const next = Math.max(0, (currentPerson[field] ?? 0) + delta);
    if (delta > 0 && next > (currentPerson[field] ?? 0)) startPhotoPrompt(field);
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

  function openCounterEditor(person: Person) {
    if (!isOwner) return;
    setEditingPerson(person);
    setCounterDraft({
      a: String(person.a ?? 0),
      b: String(person.b ?? 0),
      c: String(person.c ?? 0),
      d: String(person.d ?? 0),
      vomits: String(person.vomits ?? 0),
    });
    setEditingError('');
  }

  async function saveCounterEdit() {
    const db = supabase;
    const person = editingPerson;
    if (!db || !person || !isOwner) return;

    const counts: Record<CounterField, number> = {
      a: Number(counterDraft.a),
      b: Number(counterDraft.b),
      c: Number(counterDraft.c),
      d: Number(counterDraft.d),
      vomits: Number(counterDraft.vomits),
    };
    for (const field of counterFields) {
      if (
        !counterDraft[field].trim() ||
        !Number.isSafeInteger(counts[field]) ||
        counts[field] < 0 ||
        counts[field] > maxCounterValue
      ) {
        setEditingError('Introduce cantidades enteras entre 0 y 2.147.483.647.');
        return;
      }
    }

    setSavingEdit(true);
    setEditingError('');
    try {
      await Promise.all(counterWriteQueuesRef.current.values());
      const { data, error: updateError } = await db.from('counter_people')
        .update({ ...counts, updated_at: new Date().toISOString() })
        .eq('id', person.id)
        .eq('room', cleanRoom)
        .select('*')
        .single();
      if (updateError) throw updateError;
      setRoomPeople(peopleRef.current.map(current => current.id === data.id ? data : current));
      setEditingPerson(null);
    } catch (updateError) {
      setEditingError(updateError instanceof Error ? updateError.message : 'No se pudieron guardar las cantidades.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function saveMomentPhoto(file: File, intent: PhotoCaptureIntent) {
    if (intent.kind === 'counter' && (
      photoPromptRef.current?.expiresAt !== intent.prompt.expiresAt ||
      Date.now() >= intent.prompt.expiresAt
    )) {
      closePhotoPrompt();
      return;
    }
    const extension = momentImageExtensions[file.type];
    if (!extension) {
      setMomentError('Elige una foto JPG, PNG, WebP o HEIC.');
      return;
    }
    if (file.size > maxMomentImageSize) {
      setMomentError('La foto supera el límite de 20 MB.');
      return;
    }
    const db = supabase;
    if (!db || !myId) {
      setMomentError('No se pudo conectar con la sala para guardar la foto.');
      return;
    }

    setUploadingMoment(true);
    setMomentError('');
    setMomentNotice('');
    const path = `${cleanRoom}/${myId}/${crypto.randomUUID()}.${extension}`;
    try {
      const { error: uploadError } = await db.storage.from(momentBucket).upload(path, file, {
        contentType: file.type,
        cacheControl: '3600',
        upsert: false,
      });
      if (uploadError) throw uploadError;

      const { data, error: insertError } = await db.from('counter_moments').insert({
        room: cleanRoom,
        person_id: myId,
        person_name: me?.name || name,
        event_type: intent.kind === 'counter' ? intent.prompt.field : intent.moment.event_type,
        image_path: path,
      }).select('*').single();
      if (insertError) {
        const { error: cleanupError } = await db.storage.from(momentBucket).remove([path]);
        if (cleanupError) throw new Error(`No se pudo guardar la foto en el álbum: ${insertError.message}. Tampoco se pudo limpiar el archivo temporal: ${cleanupError.message}`);
        throw new Error('No se pudo guardar la foto en el álbum: ' + insertError.message);
      }
      setMoments(current => [data, ...current.filter(moment => moment.id !== data.id)]);
      if (intent.kind === 'counter') closePhotoPrompt();
      else setMomentNotice('Tu foto se añadió al álbum de la sala.');
    } catch (uploadError) {
      setMomentError(uploadError instanceof Error ? uploadError.message : 'No se pudo subir la foto al álbum.');
    } finally {
      setUploadingMoment(false);
    }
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
        setMoments([]);
        incomingMomentsRef.current = [];
        setIncomingMoments([]);
        setMyId('');
        setRoomInfo(null);
        closePhotoPrompt();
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

  const currentIncomingMoment = incomingMoments[incomingMomentIndex];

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

      <section className="card album-card" id="album">
        <div className="section-heading leaderboard-heading">
          <div><span className="eyebrow">RECUERDOS DE LA SALA</span><h2>Álbum</h2></div>
          <span className="member-count">{moments.length} {moments.length === 1 ? 'FOTO' : 'FOTOS'}</span>
        </div>
        {moments.length === 0 ? <p className="empty">Las fotos que hagáis al sumar aparecerán aquí para toda la sala.</p> : <div className="album-grid">
          {moments.map(moment => <figure className="moment-card" key={moment.id}>
            <img
              src={supabase?.storage.from(momentBucket).getPublicUrl(moment.image_path).data.publicUrl ?? ''}
              alt={`Foto de ${moment.person_name} al sumar ${momentEventLabel(moment.event_type).toLowerCase()}`}
              loading="lazy"
            />
            <figcaption>
              <strong>{moment.person_name}</strong>
              <span>{momentEventLabel(moment.event_type)} · {formatMomentDate(moment.created_at)}</span>
            </figcaption>
          </figure>)}
        </div>}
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
            {isOwner && <div className="member-actions">
              <button className="edit-person" type="button" aria-label={`Editar cantidades de ${person.name}`} onClick={() => openCounterEditor(person)}>Editar</button>
              {person.id !== myId && <button className="kick" type="button" disabled={busyPersonId === person.id} onClick={() => kick(person)}>{busyPersonId === person.id ? 'Quitando…' : 'Expulsar'}</button>}
            </div>}
          </div>)}</div>}
        </section>
      </section>
    </>}

    <input
      ref={photoInputRef}
      className="capture-input"
      type="file"
      accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
      capture="environment"
      aria-label="Hacer una foto del momento"
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        const intent = photoCaptureIntentRef.current;
        photoCaptureIntentRef.current = null;
        if (file && intent) void saveMomentPhoto(file, intent);
      }}
    />

    {photoPrompt && <div className="moment-overlay">
      <section className="moment-dialog" role="dialog" aria-modal="true" aria-labelledby="moment-title">
        <span className="moment-kicker">RECUERDO DE LA SALA</span>
        <span className="moment-event">{momentEventLabel(photoPrompt.field)}</span>
        <h2 id="moment-title">¡Foto del momento!</h2>
        <p>Guárdala en el álbum para que toda la sala pueda verla.</p>
        <div className="moment-countdown" aria-live="off">
          <strong>{`00:${String(photoSeconds).padStart(2, '0')}`}</strong>
          <span>{uploadingMoment ? 'GUARDANDO FOTO' : 'TIEMPO RESTANTE'}</span>
        </div>
        <button
          className="moment-camera-button"
          type="button"
          disabled={uploadingMoment}
          onClick={requestCounterPhoto}
        >
          {uploadingMoment ? 'Guardando en el álbum…' : 'Sacar foto del momento'}
        </button>
        {momentError && <p className="moment-error" role="alert">{momentError}</p>}
      </section>
    </div>}

    {currentIncomingMoment && <div className="moment-overlay">
      <section className="moment-dialog incoming-dialog" role="dialog" aria-modal="true" aria-labelledby="incoming-title">
        <span className="moment-kicker">NUEVO RECUERDO DE LA SALA</span>
        <h2 id="incoming-title">Un momento para recordar</h2>
        <div
          className="incoming-photo-frame"
          onTouchStart={event => { incomingTouchStartXRef.current = event.changedTouches.item(0)?.clientX ?? null; }}
          onTouchEnd={event => {
            const startX = incomingTouchStartXRef.current;
            const endX = event.changedTouches.item(0)?.clientX;
            incomingTouchStartXRef.current = null;
            if (startX === null || endX === undefined) return;
            if (startX - endX > 45) moveIncomingMoment(1);
            else if (endX - startX > 45) moveIncomingMoment(-1);
          }}
        >
          <img
            className="incoming-photo"
            src={supabase?.storage.from(momentBucket).getPublicUrl(currentIncomingMoment.image_path).data.publicUrl ?? ''}
            alt={`Foto de ${currentIncomingMoment.person_name}: ${momentEventLabel(currentIncomingMoment.event_type)}`}
          />
          {incomingMoments.length > 1 && <>
            <button className="incoming-nav previous" type="button" aria-label="Foto anterior" disabled={incomingMomentIndex === 0} onClick={() => moveIncomingMoment(-1)}>‹</button>
            <button className="incoming-nav next" type="button" aria-label="Foto siguiente" disabled={incomingMomentIndex === incomingMoments.length - 1} onClick={() => moveIncomingMoment(1)}>›</button>
            <span className="incoming-position">{incomingMomentIndex + 1} / {incomingMoments.length}</span>
          </>}
        </div>
        <p className="incoming-caption">{currentIncomingMoment.person_name} · {momentEventLabel(currentIncomingMoment.event_type)} · {formatMomentDate(currentIncomingMoment.created_at)}</p>
        <button className="moment-camera-button" type="button" disabled={uploadingMoment} onClick={requestReplyPhoto}>
          {uploadingMoment ? 'Guardando en el álbum…' : 'Sacar otra foto'}
        </button>
        <button className="moment-cancel-button" type="button" disabled={uploadingMoment} onClick={dismissIncomingMoments}>
          Cancelar y entrar
        </button>
        {momentNotice && <p className="moment-notice" role="status">{momentNotice}</p>}
        {momentError && <p className="moment-error" role="alert">{momentError}</p>}
      </section>
    </div>}

    {editingPerson && <div className="moment-overlay">
      <section className="moment-dialog admin-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-edit-title">
        <span className="moment-kicker">EDICIÓN DE ADMINISTRADOR</span>
        <h2 id="admin-edit-title">Editar cantidades</h2>
        <p>{editingPerson.name}</p>
        <form onSubmit={event => { event.preventDefault(); void saveCounterEdit(); }}>
          <div className="admin-edit-fields">
            {editableCounters.map(counter => <div key={counter.field}>
              <label htmlFor={`admin-count-${counter.field}`}>{counter.label}</label>
              <input
                id={`admin-count-${counter.field}`}
                type="number"
                inputMode="numeric"
                min="0"
                max={maxCounterValue}
                step="1"
                required
                value={counterDraft[counter.field]}
                disabled={savingEdit}
                onChange={event => setCounterDraft(current => ({ ...current, [counter.field]: event.target.value }))}
              />
            </div>)}
          </div>
          {editingError && <p className="moment-error" role="alert">{editingError}</p>}
          <div className="admin-edit-actions">
            <button className="moment-cancel-button" type="button" disabled={savingEdit} onClick={() => setEditingPerson(null)}>Cancelar</button>
            <button className="moment-camera-button" type="submit" disabled={savingEdit}>{savingEdit ? 'Guardando…' : 'Guardar cambios'}</button>
          </div>
        </form>
      </section>
    </div>}
  </main>;
}
