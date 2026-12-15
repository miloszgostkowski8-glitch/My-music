# MY MUSIC

Prywatna, instalowalna biblioteka muzyczna działająca w przeglądarce. Utwory z YouTube i Spotify są odtwarzane wyłącznie przez oficjalne osadzone odtwarzacze; dostępność i pełny czas odtwarzania zależą od platformy, utworu i przeglądarki. Lokalne pliki audio pozostają w IndexedDB na tym urządzeniu.

## Dane i prywatność

- Dotychczasowa biblioteka pozostaje w `localStorage` pod kluczem `mymusic`.
- Pliki audio używają bazy `MyMusicFiles` i magazynu `audio` w IndexedDB.
- Playlisty, historia i statystyki są zapisywane lokalnie w osobnych kluczach. Aplikacja nie wysyła ich na serwer.
- Wyszukiwanie YouTube korzysta z YouTube Data API v3. Klucz należy ograniczyć do domeny aplikacji i tylko tej usługi; aplikacja przechowuje go lokalnie w przeglądarce, a nie w repozytorium.
- Interfejs i lokalne pliki są dostępne offline po pierwszym poprawnym uruchomieniu. Utwory z YouTube i Spotify wymagają połączenia i mogą podlegać ograniczeniom dostawcy.

## Testy

Bez instalowania dodatkowych pakietów uruchom:

```powershell
node --test tests/app.test.cjs
```
