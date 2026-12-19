/* Fluxo — armazenamento local e acesso à nuvem.
   IndexedDB continua como armazenamento principal.
   Nenhuma conta é enviada automaticamente nesta etapa. */

(function () {
  'use strict';

  const C = globalThis.FluxoCore;
  const KEY = 'fluxo.state.v3';
  const LEGACY = 'fluxo.records.v1';
  const TABLE = 'fluxo_snapshots';

  let db = null;
  let mode = 'memory';

  // ==========================================
  // 1. ARMAZENAMENTO LOCAL
  // ==========================================

  function openDB() {
    return new Promise((resolve, reject) => {

      if (!globalThis.indexedDB) {
        return reject(Error('Sem IndexedDB'));
      }

      const req = indexedDB.open(
        'fluxo-finance-v3', 1
      );

      req.onupgradeneeded = () =>
        req.result.createObjectStore('app');

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);

      req.onblocked = () =>
        reject(Error('Banco em uso'));

    });
  }

  function readDB() {
    return new Promise((resolve, reject) => {

      const req = db
        .transaction('app', 'readonly')
        .objectStore('app')
        .get('state');

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);

    });
  }

  function writeDB(state) {
    return new Promise((resolve, reject) => {

      const tx = db.transaction(
        'app', 'readwrite'
      );

      tx.objectStore('app').put(state, 'state');

      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);

      tx.onabort = () =>
        reject(
          tx.error || Error('Gravação cancelada')
        );

    });
  }

  function localRead(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  async function init() {

    let raw;
    let warning = '';

    try {

      db = await openDB();
      raw = await readDB();
      mode = 'indexeddb';

    } catch {

      db = null;

      try {

        localStorage.setItem(
          'fluxo.probe', '1'
        );

        localStorage.removeItem('fluxo.probe');

        mode = 'local';

      } catch {

        mode = 'memory';

      }
    }

    // Recuperação dos dados existentes.

    if (raw === undefined) {

      const cached = localRead(KEY);
      const old = localRead(LEGACY);

      try {

        if (cached !== null) {

          raw = JSON.parse(cached);

        } else if (old !== null) {

          raw = {
            version: 1,
            records: JSON.parse(old)
          };

        }

      } catch {

        warning =
          'Dados antigos inválidos; restaure um backup.';

      }
    }

    let state;

    try {

      state = raw === undefined
        ? C.blank()
        : C.normalize(raw);

    } catch {

      state = C.blank();

      warning =
        'Dados armazenados inválidos; restaure um backup.';

    }

    if (!warning && mode !== 'memory') {

      try {

        await save(state);

      } catch {

        warning =
          'Não foi possível gravar os dados iniciais.';

      }
    }

    return {
      state,
      warning,
      mode
    };
  }

  async function save(state) {

    if (mode === 'indexeddb') {
      return writeDB(state);
    }

    if (mode === 'local') {

      localStorage.setItem(
        KEY,
        JSON.stringify(state)
      );

      return;
    }

    throw Error('Armazenamento indisponível');
  }

  // ==========================================
  // 2. CONEXÃO COM SUPABASE
  // ==========================================

  function client() {

    if (!globalThis.FluxoCloud) {

      throw Error(
        'Conexão Supabase indisponível.'
      );

    }

    return globalThis.FluxoCloud.getClient();
  }

  function userInfo(user) {

    return user
      ? {
          id: user.id,
          email: user.email || ''
        }
      : null;

  }

  // ==========================================
  // 3. LOGIN E AUTENTICAÇÃO
  // ==========================================

  async function session() {

    const { data, error } =
      await client().auth.getSession();

    if (error) throw error;

    return userInfo(data.session?.user);
  }

  async function signIn(email, password) {

    const { data, error } =
      await client().auth.signInWithPassword({

        email: String(email).trim(),
        password

      });

    if (error) throw error;

    if (!data.user || !data.session) {

      throw Error(
        'Não foi possível iniciar a sessão.'
      );

    }

    return userInfo(data.user);
  }

  async function signOut() {

    const { error } =
      await client().auth.signOut({
        scope: 'local'
      });

    if (error) throw error;
  }

  async function requireUser(expectedId) {

    const user = await session();

    if (!user) {

      throw Error(
        'Entre na sua conta para sincronizar.'
      );

    }

    if (
      expectedId !== undefined &&
      user.id !== expectedId
    ) {

      throw Error(
        'A conta ativa mudou. Inicie a sincronização novamente.'
      );

    }

    return user;
  }

  // ==========================================
  // 4. CONTROLE DE REVISÕES
  // ==========================================

  function revisionNumber(value) {

    const n = Number(value);

    if (!Number.isSafeInteger(n) || n < 1) {

      throw Error(
        'Revisão inválida no banco de dados.'
      );

    }

    return n;
  }

  function conflict() {

    const error = Error(
      'Os dados na nuvem mudaram. Atualize antes de salvar novamente.'
    );

    error.code = 'FLUXO_CONFLICT';

    return error;
  }

  // ==========================================
  // 5. BUSCAR DADOS NA NUVEM
  // ==========================================

  async function readCloud(expectedUserId) {

    const user = await requireUser(
      expectedUserId
    );

    const { data, error } = await client()

      .from(TABLE)
      .select('data,revision,updated_at')
      .eq('user_id', user.id)
      .maybeSingle();

    if (error) throw error;

    if (!data) {

      return {
        userId: user.id,
        state: null,
        revision: null,
        updatedAt: null
      };

    }

    if (
      !data.data ||
      typeof data.data !== 'object' ||
      Array.isArray(data.data)
    ) {

      throw Error(
        'Dados inválidos na nuvem.'
      );

    }

    return {
      userId: user.id,
      state: C.normalize(data.data),
      revision: revisionNumber(data.revision),
      updatedAt: data.updated_at
    };
  }

  // ==========================================
  // 6. SALVAR DADOS NA NUVEM
  // ==========================================

  async function writeCloud(state, previous) {

    // Exige leitura anterior para evitar
    // sobrescrever dados de outro dispositivo.

    if (
      !previous ||
      typeof previous.userId !== 'string' ||
      !(
        previous.revision === null ||
        (
          Number.isSafeInteger(previous.revision) &&
          previous.revision >= 1
        )
      )
    ) {

      throw Error(
        'Leia os dados da nuvem antes de salvar.'
      );

    }

    if (
      !state ||
      typeof state !== 'object' ||
      Array.isArray(state)
    ) {

      throw Error('Estado local inválido.');

    }

    const snapshot =
      JSON.parse(JSON.stringify(state));

    const expectedUserId = previous.userId;
    const expectedRevision = previous.revision;

    const user = await requireUser(
      expectedUserId
    );

    const table = client().from(TABLE);

    let result;

    if (expectedRevision === null) {

      // Primeiro envio para a nuvem.

      result = await table.insert({

        user_id: user.id,
        data: snapshot

      })
      .select('revision,updated_at')
      .single();

      if (result.error?.code === '23505') {
        throw conflict();
      }

    } else {

      // Atualiza somente a revisão conhecida.

      result = await table

        .update({
          data: snapshot
        })

        .eq('user_id', user.id)
        .eq('revision', expectedRevision)
        .select('revision,updated_at')
        .maybeSingle();

    }

    if (result.error) {
      throw result.error;
    }

    if (!result.data) {
      throw conflict();
    }

    return {

      userId: user.id,

      revision: revisionNumber(
        result.data.revision
      ),

      updatedAt: result.data.updated_at

    };
  }

  // ==========================================
  // 7. INTEGRAÇÃO COM O APLICATIVO
  // ==========================================

  globalThis.FluxoStorage = {

    init,
    save,

    mode: () => mode,

    cloud: Object.freeze({

      session,
      signIn,
      signOut,

      read: readCloud,
      write: writeCloud

    })

  };

})();
