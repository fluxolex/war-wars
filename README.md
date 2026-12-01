# War Wars

[![Deploy to Heroku](https://www.herokucdn.com/deploy/button.svg)](https://www.heroku.com/deploy?template=https://github.com/fluxolex/war-wars)

Wieloosobowa gra strategiczna w przeglądarce. Każdy gracz co jakiś czas (domyślnie co 24h) dostaje punkt akcji
i może go wydać na ruch, atak, prezent dla innego gracza lub zwiększenie zasięgu. Wygrywa ostatni żywy gracz.

## Uruchomienie

Wymagany Node.js 22.5+ (używa wbudowanego `node:sqlite`).

```powershell
npm install
npm start
```

Gra działa pod http://localhost:3000. W trybie deweloperskim (gdy `NODE_ENV` nie jest `production`) na ekranie
logowania jest pole „tryb deweloperski”, które pozwala wejść jako dowolny testowy gracz – np. otwórz kilka okien
incognito, żeby grać samemu ze sobą.

- `npm run dev` – serwer z automatycznym restartem po zmianach
- `npm test` – testy silnika gry

## Uruchomienie na Heroku (jedno kliknięcie)

Kliknij przycisk **Deploy to Heroku** powyżej, podaj nazwę aplikacji i zatwierdź. Heroku samo:
- zbuduje aplikację (Node.js 22),
- doda bazę **Heroku Postgres** (plan `essential-0`), w której gra trwale zapisuje stan,
- uruchomi jeden dyno `web` (plan `basic` – działa bez usypiania, więc tury naliczają się punktualnie).

Oba plany są płatne wg cennika Heroku. Gra musi działać na **jednym** dynie (stan gier jest trzymany w pamięci
procesu i co kilka sekund zapisywany do Postgresa).

Logowanie przez Google/Facebook/Discord włączysz, wpisując klucze w *Settings → Config Vars*; adres przekierowania
to `https://<twoja-aplikacja>.herokuapp.com/auth/<google|facebook|discord>/callback`.

## Logowanie (Google / Facebook / Discord / email)

Email + hasło działa od razu. Logowanie przez serwisy zewnętrzne włącza się po ustawieniu kluczy w pliku `.env`
(wzór w `.env.example`). Dla każdego dostawcy trzeba utworzyć aplikację OAuth i dodać adres przekierowania
`BASE_URL/auth/<google|facebook|discord>/callback`. Konta są łączone po zweryfikowanym adresie email.

## Zasady (domyślne)

- Plansza kwadratowa, bok = liczba graczy, każdy dostaje losowe pole.
- Co 24h każdy żywy gracz dostaje 1 punkt akcji; punkty można zbierać.
- Akcje: ruch o 1 pole (1 pkt), atak gracza w zasięgu (1 pkt), podarowanie punktu graczowi w zasięgu (1 pkt),
  zasięg +1 (2 pkt).
- Zasięg to „okrąg” na siatce: pole jest w zasięgu r, gdy `dx² + dy² ≤ r² + r` (r=1 to 8 sąsiednich pól).
- Każdy ma 3 życia. Gracze widzą pozycje innych, ale nie ich życia, punkty, zasięg ani kto kogo atakował.
- Czat ogólny gry, prywatne wiadomości oraz grupy (nieformalne sojusze) widoczne tylko dla członków.

## Ustawienia lobby

| Ustawienie | Opcje |
|---|---|
| Punkt akcji co | minuty / godziny / dni |
| Data rozpoczęcia | automatyczny start o podanej godzinie (lub ręcznie przez właściciela) |
| Maks. liczba graczy | 2–100 |
| Rozmiar planszy | 0 = liczba graczy, lub stały |
| Zmniejszanie mapy | nie / usuwanie pustych wierszy i kolumn / zdejmowanie pustych krawędzi (co turę) |
| Rozstawienie | losowo / jeden gracz na wiersz i kolumnę / równe odstępy / gracze wybierają pozycję |
| Aktualizacja planszy | dynamiczna (akcje od razu) / turowa (akcje planowane i rozliczane jednocześnie na koniec tury) |
| Nagroda za zabicie | brak / +1 punkt / przejęcie punktów ofiary |
| Mapa kula | krawędzie planszy się łączą |
| Chodzenie na ukos | tak / nie |
| Podarunek tylko w zasięgu | tak / nie |
| Gracz widzi, kto dał mu punkt | tak / nie |
| Widać, kto Cię zaatakował | tak / nie |
| Życia, startowy zasięg, startowe punkty, koszt zasięgu | liczby |

Tryb turowy rozlicza akcje w kolejności: zasięg → prezenty → ruchy (jeśli kilku graczy wchodzi na to samo pole,
nikt nie wchodzi) → ataki (jednocześnie). Nieudane akcje zwracają punkty.

## Struktura

```
server/
  engine.js   – czysty silnik gry (zasady, tury, mgła wojny) – testowany w test/engine.test.js
  games.js    – zapis stanu gier, rozsyłanie widoków, scheduler tur i auto-startu
  api.js      – REST: znajomi, powiadomienia, lobby, akcje gry, grupy, czat
  auth.js     – sesje, email+hasło, OAuth (Google/Facebook/Discord), logowanie deweloperskie
  db.js       – SQLite (data/warwars.db)
  persist.js  – zapis/odtworzenie pliku SQLite w Postgresie, gdy ustawiono DATABASE_URL (Heroku)
  index.js    – Express + Socket.IO
public/       – klient (vanilla JS, bez budowania), responsywny pod telefony; ikony SVG w icons.js
```

Serwer jest jedynym źródłem prawdy, a klient dostaje tylko widok „przez mgłę wojny”, więc ukrytych informacji
nie da się podejrzeć w przeglądarce. Docelowe aplikacje na telefony/komputery mogą korzystać z tego samego API
(REST + Socket.IO), np. przez opakowanie klienta w Capacitor / Electron.
