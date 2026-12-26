import { http } from '@google-cloud/functions-framework';
import { randomUUID } from 'node:crypto';
import { loadEnvFile } from 'node:process';

loadEnvFile('.env');

http('discogsAuth', async (req, res) => {  
  res.set('Access-Control-Allow-Origin', 'https://mattmclean.net');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).send('');

  const apiOrigin = 'https://api.discogs.com';
  const { requestType, verifier, token, tokenSecret, username } = req.body ?? {};
  const params = {
    oauth_consumer_key: process.env.CONSUMER_KEY,
    oauth_nonce: randomUUID(),
    oauth_signature: `${process.env.CONSUMER_SECRET}&`,
    oauth_signature_method: 'PLAINTEXT',
    oauth_timestamp: Math.floor(Date.now() / 1000),
  };
  if (token) params.oauth_token = token;
  if (tokenSecret) params.oauth_signature = `${process.env.CONSUMER_SECRET}&${tokenSecret}`;

  try {
    if (requestType === 'request') {
      params.oauth_callback = 'https://mattmclean.net/apps/music-library/index.html';
      const requestData = await discogsRequest('GET', `${apiOrigin}/oauth/request_token`, params);
      if (requestData) {
        const text = await requestData.text();
        if (!requestData.ok) return res.status(requestData.status).type('text/plain').send(text);
        res.send(Object.fromEntries(new URLSearchParams(text)));
      }
    }
  } catch (error) {
    console.error(error.message);
    res.status(error.status ?? 502).send({ error: error.message });
  }
  try {
    if (requestType === 'access') {
      params.oauth_verifier = verifier;
      const accessData = await discogsRequest('POST', `${apiOrigin}/oauth/access_token`, params);
      if (accessData) {
        const text = await accessData.text();
        res.send(text);
      }
    }
  } catch (error) {
    console.error(error.message);
    res.status(error.status ?? 502).send({ error: error.message });
  }
  try {
    if (requestType === 'identity') {
      const identityData = await discogsRequest('GET',`${apiOrigin}/oauth/identity`, params);
      if (identityData) {
        const json = await identityData.json();
        res.send(json);
      }
    }
  } catch (error) {
    console.error(error.message);
    res.status(error.status ?? 502).send({ error: error.message });
  }
  try {
    if (requestType === 'folders') {
      const foldersData = await discogsRequest('GET',`${apiOrigin}/users/${username}/collection/folders`, params);
      if (foldersData) {
        const foldersDataJson = await foldersData.json();
        if (foldersDataJson?.folders?.length) {
          // Exclude default folders (ids 0 and 1)
          const allFolder = foldersDataJson.folders.find(folder => folder.id === 0);
          const uncategorizedFolder = foldersDataJson.folders.find(folder => folder.id === 1);
          if (allFolder) {
            foldersDataJson.folders.splice(foldersDataJson.folders.indexOf(allFolder), 1);
          }

          if (uncategorizedFolder) {
            foldersDataJson.folders.splice(foldersDataJson.folders.indexOf(uncategorizedFolder), 1);
          }

          for (const folder of foldersDataJson.folders) {
            let firstPage;
            let firstPageData;
            let nextPage;
            let nextPageData;
            folder.contents = [];

            firstPageData = await discogsRequest(
              'GET',
              `${apiOrigin}/users/${username}/collection/folders/${folder.id}/releases?page=1&per_page=100&sort=artist`,
              params
            );
            if (firstPageData) {
              firstPage = await firstPageData.json();
              if (firstPage) {
                folder.contents = [...firstPage.releases];

                // Get subsequent pages
                for (let page = 2; page <= firstPage.pagination.pages; page++) {
                  nextPageData = await discogsRequest(
                    'GET',
                    `${apiOrigin}/users/${username}/collection/folders/${folder.id}/releases?page=${page}&per_page=100&sort=artist`,
                    params
                  );
                  if (nextPageData) {
                    nextPage = await nextPageData.json();
                    folder.contents = [...folder.contents, ...nextPage.releases];
                  }
                }
              }
            }
          }
          res.send(foldersDataJson);
        }
      }
    }
  } catch (error) {
    console.error(error.message);
    res.status(error.status ?? 502).send({ error: error.message });
  }
  
  async function discogsRequest(method, endpoint, params) {
    const authorization = 'OAuth ' + Object.entries({
      ...params,
      oauth_nonce: randomUUID(),
      oauth_timestampe: Math.floor(Date.now() / 1000),
    }).map(([k, v]) => `${k}="${encodeURIComponent(v)}"`).join(', ');

    const discogsResponse = await fetch(endpoint, {
      method,
      headers: {
        Authorization: authorization,
        'User-Agent': 'MusicLibrary/1.0 +https://mattmclean.net',
      },
      signal: AbortSignal.timeout(15_000),
    });

    console.log(endpoint, discogsResponse.status,
    discogsResponse.headers.get('x-discogs-ratelimit-remaining'));

    if (!discogsResponse.ok) {
      const error = new Error(`Discogs ${discogsResponse.status}: ${await discogsResponse.text()}`);
      error.status = discogsResponse.status;
      throw error;
    }
    return discogsResponse;
  }
});
