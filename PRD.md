# PRD: Agent wzrostu, Akcje i plan treści

**Status:** zakres etapów 1–4 przyjęty do specyfikacji
**Data:** 2026-12-03
**Punkt odniesienia:** `main` @ `cc430be7` oraz zrzuty ekranu innej aplikacji do widoczności w AI (dalej: „aplikacja referencyjna”)

## 1. Podsumowanie

OpenSEO zbiera dużo danych: pozycje, audyty, widoczność w AI, ruch botów i Search Console. Użytkownik musi jednak sam przejść przez kilkanaście stron i zdecydować, co zrobić najpierw.

Ten dokument opisuje warstwę, która odpowiada na pytanie **„co zrobić teraz, żeby zyskać najwięcej?”**. Składa się z trzech głównych części:

1. **Agent wzrostu** analizuje dane projektu i wskazuje następne kroki o największym spodziewanym efekcie.
2. **Akcje** to lista zadań generowanych automatycznie. Użytkownik je zachowuje lub odrzuca, przypisuje, wykonuje i sprawdza ich efekt.
3. **Plan treści** wybiera tematy na podstawie rzeczywistego popytu w wyszukiwarkach i przekazuje je do istniejącego kreatora artykułów.

Pozostałe pomysły ze zrzutów (fan-out queries, persony, typy źródeł, pozycjonowanie marki) zasilają te trzy części i są opisane w sekcji 8.

Przenosimy funkcje, nie wygląd. Nazwy, układ i teksty pozostają w stylu OpenSEO, a interfejs jest po angielsku.

## 2. Co OpenSEO już ma

Sprawdzone w kodzie. Tych elementów nie budujemy od nowa.

| Obszar             | Stan w OpenSEO                                                                                         | Czego brakuje                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Agent AI           | Czat SAM z dostępem do większości narzędzi OpenSEO, umiejętności i pamięci projektu                    | Jest w wersji beta i ukryty w menu (działa tylko po wpisaniu adresu). Nie uruchamia się sam, nie tworzy zadań i ma stałe podpowiedzi |
| Zadania            | Rekomendacje treści (write, publish, index, optimize, sponsor), rekomendacje schema, problemy z audytu | Trzy osobne listy. Brak wspólnej kolejki, wykonawcy, outreachu i pomiaru efektu                                                      |
| Tworzenie treści   | Kreator artykułu, baza wiedzy, biblioteka, wersje, IndexNow, liczba cytowań                            | Rekomendacje „write” wynikają z priorytetu promptu i luki w widoczności, nie z liczby wyszukiwań                                     |
| Słowa kluczowe     | Wolumen, trudność, słowa konkurencji, zapisane słowa i tagi                                            | Wyniki nie trafiają do planu treści                                                                                                  |
| Search Console     | Wyniki, striking distance, szanse łączone z GA4 (`get_search_opportunities`)                           | Szanse są dostępne tylko przez MCP i SAM-a                                                                                           |
| Grupowanie słów    | Umiejętność `keyword-clustering` dla agenta                                                            | Brak zapisanych klastrów i ekranu w aplikacji                                                                                        |
| Fan-out queries    | Prompt Explorer pokazuje je dla pojedynczego zapytania                                                 | Śledzone odpowiedzi ich nie zapisują                                                                                                 |
| Konkurenci w AI    | Wzmianki, cytowania i średnia pozycja; share of voice w Brand Lookup                                   | Share of voice dla śledzonych promptów                                                                                               |
| Źródła             | Własne, konkurencji i pozostałe, wizyty, DR                                                            | Typ źródła (katalog, ranking, UGC, redakcja) i filtr luk                                                                             |
| Postrzeganie marki | Sentyment, luki kontekstowe, audyt zgodności faktów                                                    | Atrybuty marki i ich zmiana w czasie                                                                                                 |
| Ruch botów         | Cloudflare Logpush i Worker, Node, PHP, nginx                                                          | Vercel, Fastly, wtyczka WordPress                                                                                                    |
| Reklamy w AI       | Strona AI Ads                                                                                          | Nic w tym zakresie                                                                                                                   |
| Rynek              | Jeden kraj i język na tracker                                                                          | Miasta, wiele rynków i języków                                                                                                       |
| Wdrożenie projektu | Analiza strony, konkurenci, tematy i prompty                                                           | Oferta i persony jako osobne dane                                                                                                    |

## 3. Cele i miary

| Cel                            | Miara                                                                         | Wartość docelowa                               |
| ------------------------------ | ----------------------------------------------------------------------------- | ---------------------------------------------- |
| Użytkownik wie, co zrobić      | Czas od wejścia do pierwszej zachowanej akcji                                 | poniżej 5 minut przy gotowych danych           |
| Propozycje są trafne           | Odsetek propozycji zachowanych, a nie odrzuconych                             | co najmniej 50%                                |
| Propozycje są oparte na danych | Propozycje z co najmniej jednym dowodem z danych projektu lub podanym źródłem | 100%                                           |
| Akcje są wykonywane            | Zachowane akcje ukończone w 30 dni                                            | co najmniej 30%                                |
| Plan opiera się na popycie     | Tematy w planie z podanym źródłem popytu                                      | 100%                                           |
| Efekt jest widoczny            | Ukończone akcje z porównaniem przed i po                                      | co najmniej 80% tych, które mają mierzalny cel |

Wartości docelowe to propozycje do weryfikacji na pierwszych projektach.

### Poza zakresem

- Samodzielne publikowanie w CMS i automatyczna wysyłka maili do zewnętrznych serwisów.
- Kupowanie linków i artykułów sponsorowanych (zgodnie z wcześniejszą decyzją).
- Obietnice konkretnego wzrostu ruchu. Pokazujemy szansę i dane, z których wynika.
- Tłumaczenie interfejsu.

## 4. Użytkownicy

- **Właściciel firmy** chce krótkiej listy rzeczy do zrobienia, napisanej prostym językiem.
- **Specjalista SEO lub content** chce widzieć dane za rekomendacją i zmieniać priorytety.
- **Agencja** prowadzi wiele projektów, rozdziela pracę i raportuje efekty.
- **Zewnętrzny agent AI** (np. Claude przez MCP) pobiera akcje, wykonuje je i oznacza jako gotowe.

## 5. Agent wzrostu (P1)

### Jak działa

1. Użytkownik klika **Find next actions** albo włącza harmonogram. Przed startem widzi szacowany koszt.
2. Analiza działa w tle. Można zamknąć stronę i wrócić później.
3. System zbiera sygnały z danych projektu. Najpierw używa tego, co jest już zapisane.
4. Reguły w kodzie tworzą i punktują kandydatów. Model językowy ich grupuje, opisuje i uzupełnia kroki.
5. Użytkownik dostaje podsumowanie z **trzema najważniejszymi krokami** i listę nowych akcji do przejrzenia.

### Sygnały

- Prompty, w których pojawia się konkurent, a marka nie.
- Strony z pozycji 4–20 w Search Console i ich wyniki w GA4.
- Często cytowane strony zewnętrzne, które nie wspominają marki.
- Problemy z audytu, gotowości na AI, schema i indeksacji.
- Spadki pozycji, kliknięć, widoczności lub cytowań.
- Błędne informacje o marce w odpowiedziach AI.
- Strony z błędami napotkanymi przez boty AI.
- Tematy z planu treści (sekcja 7).

### Priorytet

Każda akcja ma szansę **High**, **Medium** lub **Low** oraz szacowany nakład pracy. Wynik liczy kod, a nie model:

`priorytet = popyt × luka × wartość biznesowa × pewność danych ÷ nakład`

- **Popyt:** wyszukiwania, wyświetlenia lub liczba promptów.
- **Luka:** odległość od lidera lub od pierwszej strony wyników.
- **Wartość biznesowa:** priorytet promptu, konwersje z GA4, cel projektu.
- **Pewność:** ilość i świeżość danych. Mała próba obniża wynik i jest wyraźnie oznaczona.

Wagi ustalimy przy planowaniu i sprawdzimy na rzeczywistych projektach.

### Czat

- SAM trafia do menu jako **AI Agent** (decyzja 1).
- Po analizie powstaje rozmowa z wnioskami, tabelą i odnośnikami do danych.
- Podpowiedzi pytań wynikają z bieżących danych projektu.
- Agent może zaproponować akcję i dodać ją do listy po potwierdzeniu.
- Odpowiedzi są w języku użytkownika.
- Agent podaje wielkość próby i nie uogólnia jej na wszystkie modele AI.

### Wymagania

- **FR-101** Użytkownik MUSI móc uruchomić analizę ręcznie oraz ustawić ją co tydzień lub co miesiąc. Harmonogram jest domyślnie wyłączony.
- **FR-102** System MUSI pokazać szacowany koszt przed startem i respektować limit kosztu jednej analizy.
- **FR-103** W projekcie MOŻE działać tylko jedna analiza naraz. Przerwana analiza MUSI dać się wznowić lub uruchomić ponownie.
- **FR-104** Każda propozycja MUSI mieć uzasadnienie i odnośnik do dowodu.
- **FR-105** Brak integracji NIE MOŻE blokować analizy. System pokazuje, których danych zabrakło i co dałoby ich podłączenie.
- **FR-106** Treści ze stron WWW i odpowiedzi AI są danymi, nie poleceniami. Analiza NIE MOŻE na ich podstawie uruchamiać działań.
- **FR-107** Odrzucona akcja NIE MOŻE wracać, chyba że dane istotnie się zmienią. Wtedy system podaje powód.

## 6. Akcje (P1)

### Ekrany

- **Review:** nowe propozycje pogrupowane w tematy, z przyciskami **Keep**, **Dismiss** i **Keep all**.
- **Tasks:** zachowane zadania z wykonawcą, typem, szansą, nakładem, terminem i statusem. Filtry, sortowanie i eksport CSV.
- **Issues:** problemy techniczne z istniejących audytów w jednym miejscu.
- **Impact:** wyniki przed i po wykonaniu akcji.

### Typy i wykonanie

| Typ       | Przykład                                  | Co robi przycisk wykonania                                |
| --------- | ----------------------------------------- | --------------------------------------------------------- |
| Content   | Nowa strona oferty dla wybranej branży    | Otwiera kreator artykułu z wypełnionym tematem i briefem  |
| Optimize  | Uzupełnienie strony z pozycji 8           | Otwiera optymalizację istniejącej treści                  |
| Outreach  | Zgłoszenie do cytowanego zestawienia firm | Tworzy szkic wiadomości i listę kroków. Wysyła użytkownik |
| Technical | Naprawa strony zwracającej 404 botom AI   | Pokazuje adresy, instrukcję i ponowne sprawdzenie         |
| Schema    | Brak danych Organization                  | Otwiera generator schema                                  |
| Indexing  | Strona niezgłoszona do indeksacji         | Wysyła adres przez IndexNow po potwierdzeniu              |
| Facts     | Model podaje błędne miasto                | Wskazuje źródła do poprawienia                            |

### Cykl życia

`proposed → open → in progress → done → measured`

Propozycję można też odrzucić (`dismissed`). Ukończone zadanie można ponownie otworzyć.

### Pomiar efektu

- Przy oznaczeniu **Done** system zapisuje stan początkowy powiązanych promptów, stron i słów.
- Porównania powstają po 2, 4 i 8 tygodniach.
- Ekran mówi o **zmianie po wykonaniu akcji**, nie o dowiedzionej przyczynie.
- Jeśli danych jest za mało, ekran to pokazuje zamiast wyniku 0.

### Wymagania

- **FR-201** Każda akcja MUSI mieć tytuł, typ, temat, uzasadnienie, dowody, kroki, szansę, nakład i status.
- **FR-202** Użytkownik MUSI móc zachować lub odrzucić pojedynczą propozycję i całą grupę.
- **FR-203** Użytkownik MUSI móc dodać własną akcję, edytować ją, przypisać członkowi zespołu i ustawić termin.
- **FR-204** Istniejące rekomendacje treści i schema oraz problemy z audytu MUSZĄ zasilać listę bez duplikatów. Zmiana statusu w jednym miejscu jest widoczna w drugim.
- **FR-205** Działanie płatne lub widoczne na zewnątrz MUSI wymagać potwierdzenia.
- **FR-206** Akcje MUSZĄ być dostępne przez MCP: lista, szczegóły, utworzenie, zmiana statusu i uruchomienie analizy.
- **FR-207** Usunięcie promptu lub strony NIE MOŻE usuwać historii ukończonych akcji.

## 7. Plan treści z rzeczywistego popytu (P1)

### Źródła popytu

| Źródło                  | Co wnosi                                                  | Stan                      |
| ----------------------- | --------------------------------------------------------- | ------------------------- |
| Google Search Console   | Rzeczywiste zapytania, wyświetlenia, kliknięcia i pozycje | Integracja istnieje       |
| Wolumen i trudność słów | Miesięczne wyszukiwania i sezonowość                      | Istnieje (DataForSEO)     |
| Słowa konkurencji       | Tematy, na które konkurenci są widoczni                   | Istnieje (DataForSEO)     |
| Fan-out queries         | Zapytania, które model wykonuje przed odpowiedzią         | Do zapisania (sekcja 8.1) |
| Bing Webmaster Tools    | Zapytania z Bing                                          | Nowa integracja, P2       |

Plan działa też bez Search Console. Wtedy opiera się na wolumenie i słowach konkurencji, a ekran wyjaśnia, że brakuje danych własnych.

### Jak powstaje plan

1. Zebranie słów ze źródeł i usunięcie duplikatów oraz słów spoza oferty.
2. Grupowanie słów o tej samej intencji w tematy. Jeden temat to jedna strona.
3. Dopasowanie do istniejących stron: **nowa strona**, **optymalizacja** lub **pominięcie**.
4. Wykrycie kanibalizacji, gdy kilka stron walczy o to samo zapytanie.
5. Punktacja według popytu, trudności, luki względem konkurencji, dopasowania do oferty i widoczności w AI.
6. Ułożenie tematów w kalendarzu według liczby artykułów, które zespół może przygotować w miesiącu.

### Ekrany

- **Overview:** wyświetlenia, wyniki planu i najlepsze strony.
- **Topics:** temat, główne słowo, łączny wolumen, trudność, intencja, pozycja, źródła popytu i rekomendacja.
- **Plan:** kalendarz z tematem, autorem, terminem i statusem.
- **Library:** obecna biblioteka treści.

Szczegóły tematu pokazują wszystkie słowa, konkurencyjne strony, powiązane prompty i proponowany brief. Przycisk **Write** otwiera istniejący kreator.

### Wymagania

- **FR-301** Każdy temat MUSI pokazywać źródło i datę danych o popycie. Wartości szacowane są odróżnione od danych z Search Console.
- **FR-302** Model językowy NIE MOŻE wymyślać wolumenu. Brak danych jest pokazany jako brak danych, a nie 0.
- **FR-303** Wolumeny są pobierane dla kraju i języka projektu.
- **FR-304** Użytkownik MUSI móc łączyć, dzielić, odrzucać i przypinać tematy. Odświeżenie planu zachowuje te decyzje.
- **FR-305** Zaakceptowany temat MUSI tworzyć akcję typu Content lub Optimize.
- **FR-306** Brief MUSI zawierać słowa tematu, intencję, powiązane pytania i materiały z bazy wiedzy.
- **FR-307** Odświeżenie planu pokazuje koszt i nie pobiera ponownie danych, które są wciąż aktualne.
- **FR-308** Tematy i plan MUSZĄ być dostępne przez MCP i w eksporcie CSV.

## 8. Elementy wspierające

### 8.1 Fan-out queries (P1)

Zapis zapytań, które model wykonuje przed odpowiedzią, dla każdej śledzonej odpowiedzi. Strona pokazuje zapytanie, prompt, silnik, liczbę odpowiedzi i datę, z wyszukiwaniem i eksportem. Z wiersza można dodać słowo do planu treści.

DataForSEO udostępnia pole `fan_out_queries` w scraperze ChatGPT, ale nie gwarantuje jego obecności. Dokumentacja pomocy wskazuje na parametr `force_web_search`, którego tracker obecnie nie ustawia. Jego włączenie może zmienić odpowiedzi i zerwać porównywalność z historią, więc wymaga wcześniejszego testu. Brak pola oznacza „nie zebrano”.

### 8.2 Oferta i persony (P2)

Produkty, usługi i persony zapisane jako osobne dane projektu, proponowane na podstawie strony i edytowane przez użytkownika. Prompty i tematy można do nich przypisać, a wyniki filtrować według nich.

### 8.3 Typy źródeł i luki (P2)

Klasyfikacja cytowanych stron: katalog, ranking, UGC, redakcja, instytucja, strona komercyjna, konkurent, inne. Filtr **Gap** pokazuje strony, które wymieniają konkurenta, a pomijają markę. Te strony są głównym źródłem akcji Outreach, więc podstawowa klasyfikacja rankingów i katalogów wchodzi już w etapie 1.

### 8.4 Konkurenci (P2)

Share of voice dla śledzonych promptów, trend w czasie i obecność w źródłach.

### 8.5 Postrzeganie i pozycjonowanie (P3)

Atrybuty, z którymi modele łączą markę, w podziale na kategorię, odbiorców, wyróżniki i obiekcje. Cykliczny audyt pokazuje zmiany, a mapa cieplna porównuje markę z konkurentami. Moduł korzysta z Brand Analysis i pokazuje koszt przed włączeniem.

### 8.6 Rynki (P3)

Wiele krajów i języków oraz miasta w jednym projekcie. To duża zmiana, bo tracker ma dziś jeden rynek, a obsługę miast trzeba sprawdzić dla każdego silnika.

### 8.7 Kolejne integracje (P3)

- Ruch botów: Vercel Log Drain, Fastly i wtyczka WordPress.
- Microsoft Copilot: DataForSEO zwraca podsumowania Copilot w API wyników Bing. Nie znaleźliśmy osobnego scrapera Copilot.
- Raport AI Performance z Bing Webmaster Tools: nie potwierdziliśmy dostępu przez API.

### Niejasne na zrzutach

Strony **Authority**, **Source Flow** i **Responses** nie mają pokazanej zawartości. Nie planujemy ich bez dodatkowych zrzutów. OpenSEO ma już profil linków i listę odpowiedzi.

## 9. Założenia techniczne

- **Przetwarzanie w tle:** nowe rodzaje zadań w `GrowthJobWorkflow`, harmonogram w istniejącym cronie.
- **Dane:** nowe tabele dla analiz, akcji, dowodów, pomiarów, tematów i słów tematu. Relacje w tabelach, nie w JSON. SQLite i Postgres w parze.
- **Rekomendacje:** `content_recommendations` i rekomendacje schema pozostają źródłem prawdy, a akcja do nich odsyła.
- **Koszty:** istniejące sprawdzanie środków i rozliczanie OpenRouter oraz DataForSEO.
- **Dostęp:** te same zasady co w projekcie i organizacji. Wykonawcą może być tylko członek organizacji.
- **Tryby:** hosted i self-host. Bez klucza OpenRouter działają punktacja, zadania i lista tematów. Opisy, grupowanie przez model i czat wymagają klucza.
- **Powiadomienia:** w aplikacji. Self-host nie wysyła dziś maili.

## 10. Etapy

| Etap | Zakres                                                                                       | Co dostaje użytkownik                      |
| ---- | -------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 1    | Akcje: model danych, Review, Tasks, import istniejących rekomendacji, podstawowe typy źródeł | Jedna lista zadań, bez modelu językowego   |
| 2    | Agent wzrostu: analiza, punktacja, trzy najważniejsze kroki, czat w menu                     | Automatyczne propozycje z uzasadnieniem    |
| 3    | Plan treści: Topics, Plan, przekazanie do kreatora; fan-out queries                          | Plan oparty na rzeczywistym popycie        |
| 4    | Impact, harmonogram, pełny zestaw narzędzi MCP                                               | Pomiar efektu i praca zewnętrznych agentów |
| 5    | Oferta i persony, pełne typy źródeł, share of voice, Bing Webmaster Tools                    | Dokładniejsze priorytety                   |
| 6    | Pozycjonowanie, rynki, kolejne integracje                                                    | Rozszerzenia                               |

Narzędzia MCP do listy i zmiany statusu akcji powstają już w etapie 1. Etapy 1–4 realizują główny cel dokumentu.

## 11. Ryzyka

| Ryzyko                                 | Ograniczenie                                                            |
| -------------------------------------- | ----------------------------------------------------------------------- |
| Ogólnikowe porady                      | Wymagany dowód, punktacja w kodzie, mierzenie odrzuceń                  |
| Zbyt wiele zadań                       | Limit nowych propozycji na analizę, np. 10                              |
| Niekontrolowany koszt                  | Szacunek, limit, ponowne użycie danych, harmonogram domyślnie wyłączony |
| Mylące przypisanie efektu              | Porównanie przed i po bez deklarowania przyczyny                        |
| Mało danych w nowym projekcie          | Akcje konfiguracyjne i wyraźna informacja o próbie                      |
| Złośliwa treść na analizowanej stronie | FR-106 i potwierdzanie działań przez użytkownika                        |
| Niska jakość outreachu                 | Tylko szkice i ręczna wysyłka                                           |

## 12. Decyzje

Przyjęte 2026-12-03: pozycje 1 i 4 oraz rozpoczęcie prac od Akcji (etap 1). Pozostałe są otwarte, a rekomendacja jest wartością domyślną.

| #   | Pytanie                                                     | Rekomendacja                                                          |
| --- | ----------------------------------------------------------- | --------------------------------------------------------------------- |
| 1   | Czy SAM wraca do menu jako AI Agent?                        | **Przyjęte:** tak, po naprawie T560 (czytelny błąd klucza OpenRouter) |
| 2   | Czy Akcje zastępują listę rekomendacji na stronie Content?  | Nie na start. Ta sama dana w dwóch widokach                           |
| 3   | Jak często działa analiza?                                  | Ręcznie, z opcją co tydzień                                           |
| 4   | Czy Bing Webmaster Tools jest potrzebny w pierwszej wersji? | **Przyjęte:** nie, zaczynamy od Search Console                        |
| 5   | Czy potrzebne są powiadomienia e-mail?                      | Później, razem z wysyłką maili w self-host                            |
| 6   | Jaki jest limit kosztu jednej analizy?                      | Ustalić po pomiarze na 2–3 projektach                                 |

## 13. Źródła zewnętrzne

- [DataForSEO: fan-out queries w LLM Scraper](https://dataforseo.com/update/fan-out-queries-in-llm-scraper-endpoint)
- [DataForSEO: dostęp do zapytań ChatGPT](https://dataforseo.com/help-center/how-to-access-search-queries-data-from-chatgpt)
- [DataForSEO: Copilot w Bing SERP API](https://dataforseo.com/update/copilot-search-comes-to-bing-serp-api)
- [Bing: AI Performance w Webmaster Tools](https://blogs.bing.com/webmaster/February-2026/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview)
- [Microsoft Q&A: pytanie o API raportu AI Performance](https://learn.microsoft.com/en-us/answers/a/12602810)

Informacje pochodzą z wyników wyszukiwania. Przed planem technicznym trzeba je potwierdzić w dokumentacji i jednym prawdziwym wywołaniem API.
