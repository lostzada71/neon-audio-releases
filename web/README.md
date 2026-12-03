# Lost Player Web

Versão web do Lost Player: mesma interface e funções do IPA (player, biblioteca, analisador, equalizador e ajustes), com integração a **Spotify**, **YouTube** e **YouTube Music**. Um único link abre no iPhone e no Android; pode ser adicionado à tela inicial como PWA.

## Rodar localmente

Qualquer servidor estático serve:

```powershell
cd web
python -m http.server 8080
```

Abra <http://localhost:8080>. (Abrir o `index.html` direto do disco funciona, mas o service worker só registra em `http(s)`.)

## Publicar

Os arquivos desta pasta são publicados em:

<https://lostzada71.github.io/neon-audio-releases/web/>

Para atualizar, basta enviar a pasta `web/` para o repositório público `neon-audio-releases` (o GitHub Pages serve direto).

## Integrações

### Spotify (oficial)

1. Entre em <https://developer.spotify.com/dashboard> e crie um app.
2. Em **Redirect URIs**, cadastre exatamente: `https://lostzada71.github.io/neon-audio-releases/web/`
3. Marque o checkbox **Web API**.
4. Copie o **Client ID** e cole em **Ajustes → Spotify → Client ID**.
5. Toque em **Conectar Spotify** na Biblioteca.

Usa OAuth 2.0 com PKCE — sem segredo e sem servidor. A Web API comanda a reprodução no **dispositivo ativo** (app do Spotify no celular, desktop ou caixa). Requer **Spotify Premium** para play/pause/pular/volume. O áudio não sai do navegador; o Web Playback SDK oficial não funciona em navegador mobile.

### YouTube e YouTube Music (oficial)

1. No Google Cloud, ative a **YouTube Data API v3**.
2. Crie uma chave de API e cole em **Ajustes → YouTube → API Key**.
3. Na Biblioteca, alterne entre **YouTube** e **YouTube Music** e busque.

O modo YouTube Music filtra a categoria Música do YouTube. **Não existe API oficial do aplicativo YouTube Music** — o que toca é o vídeo público correspondente, dentro do player IFrame oficial. Sem chave de API você ainda pode colar um link de `youtube.com`/`youtu.be` e tocar direto.

## O que funciona igual ao IPA

- Motor Web Audio com 10 filtros peaking reais (60 Hz a 16 kHz), preamp e presets.
- Fader MASTER em dB com mute e LED de clip.
- Medidores L/R (LED ou barra), pico/RMS/frequência dominante.
- RTA de 1/3 de oitava (31 bandas), pico por banda, espectrograma e osciloscópio.
- Cinco temas, brilho neon, animações e favoritos.
- **Media Session**: capa/título/artista e play/pause/próxima/anterior/seek aparecem nos controles de mídia do telefone (lock screen, Control Center, fone Bluetooth).
- Biblioteca persistida em IndexedDB, com deduplicação por nome+tamanho.

## Diferenças em relação ao app nativo

| Recurso | IPA (iOS) | Web |
|---|---|---|
| Arquivos locais | importados com seletor nativo | escolhidos no navegador e salvos em IndexedDB |
| Execução em segundo plano | suportada (`UIBackgroundModes: audio`) | limitada pelo navegador mobile |
| Pendrive USB | via app Arquivos | não acessível diretamente; use um servidor na rede (`server/README.md`) |
| Músicas em um PC | — | `python server/serve.py --music "sua pasta"` e conecte na Biblioteca |
| Spotify / YouTube | — | comandos pela Web API / player incorporado |
| EQ e medidores | no áudio do app | apenas nos arquivos locais (Spotify/YouTube tocam fora do navegador) |

As chaves de API e a biblioteca ficam apenas no seu aparelho (localStorage/IndexedDB); nada é enviado para cá.
