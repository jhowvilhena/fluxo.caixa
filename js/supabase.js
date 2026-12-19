// Fluxo — conexão com Supabase
// Utilize somente a chave pública.

(() => {
  'use strict';

  const PROJECT_URL =
    'https://uiuijdeslspjiodrehjc.supabase.co';

  const PUBLISHABLE_KEY =
    'sb_publishable_LaMLKz8NPZ3yiSiIaTcVEg_g6lWw8wX';

  let client = null;

  function getClient() {
    if (client) return client;

    const sdk = window.supabase;

    if (!sdk || typeof sdk.createClient !== 'function') {
      throw new Error(
        'Biblioteca Supabase indisponível. Verifique a conexão.'
      );
    }

    client = sdk.createClient(
      PROJECT_URL,
      PUBLISHABLE_KEY,
      {
        db: {
          schema: 'public'
        },
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
          storageKey: 'fluxo.supabase.auth.v1'
        }
      }
    );

    return client;
  }

  window.FluxoCloud = Object.freeze({
    getClient
  });
})();
