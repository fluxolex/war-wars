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

Gra zapisuje swój stan w bazie Postgres. Heroku nie wymaga płatnej bazy – wystarczy darmowa baza z zewnątrz.

**1. Załóż darmową bazę** (wystarczy jedna z opcji):
- **[Neon](https://neon.tech)** – zarejestruj się, utwórz projekt, w *Connection Details* skopiuj *Connection string*
  (zaczyna się od `postgresql://…`).
- **[Supabase](https://supabase.com)** – utwórz projekt, wejdź w *Connect* i skopiuj *Session pooler* connection string,
  wpisując w nim swoje hasło do bazy.

Darmowe plany obu serwisów w zupełności wystarczą – gra zajmuje w bazie zwykle kilkaset kilobajtów.

**2. Kliknij przycisk *Deploy to Heroku*** na górze tej strony, wklej skopiowany adres w pole `DATABASE_URL`
i zatwierdź.

Gra uruchamia się na dynie typu `eco` (najtańszy plan Heroku; Heroku nie ma już darmowych serwerów). Dyno `eco`
usypia się po 30 minutach bez ruchu – po obudzeniu gra sama nadrabia zaległe tury, więc nikt nie traci punktów,
najwyżej powiadomienia przychodzą z opóźnieniem. Gra musi działać na **jednym** dynie.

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
| Hazard | wyłączony (domyślnie) / włączony – blackjack i ruletka za punkty akcji |
| Głosowanie poległych | wyłączone (domyślnie) / próg procentowy / minimalna liczba głosów |

### Kasyno (opcja „Hazard”)

- **Blackjack** – stawka 2 pkt. Blackjack (as + figura/10) płaci 3:2, czyli +3 pkt; zwykła wygrana 1:1 (+2 pkt);
  remis zwraca stawkę. Krupier dobiera do 17. Można dobrać, stanąć albo podwoić (dopłata 2 pkt, jedna karta).
- **Ruletka europejska** (0–36) – dowolna stawka od 1 pkt: kolor, parzyste/nieparzyste, 1–18/19–36 płacą 1:1,
  tuziny 2:1, pojedynczy numer 35:1. Zero przegrywa wszystkie zakłady poza numerem 0.
- Wyniki widzi tylko grający gracz; gry rozliczają się od razu, także w trybie turowym.

### Głosowanie poległych

- Wyeliminowani gracze głosują, który żywy gracz dostanie **dodatkowy punkt akcji** przy następnej turze
  (przycisk w panelu „Głos poległych” albo kliknięcie pionka na planszy). Głos można zmienić lub wycofać.
- Punkt dostaje gracz z największą liczbą głosów, jeśli spełnia próg: **procentowy** (np. 50% poległych,
  zaokrąglane w górę) albo **liczbowy** (np. co najmniej 2 głosy). Remis – nikt nie dostaje punktu.
- Głosy są tajne: żywi widzą tylko, że głosowanie trwa; wynik zna obdarowany i polegli. Głosy zerują się co turę.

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
