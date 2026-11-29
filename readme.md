# _simpleWebGL
\
npm run server\
\
http://loclahost:3000

Ruch jednostek RTS uwzględnia budynki, zasoby oraz inne jednostki. Statki
płynnie przyspieszają, hamują i zmieniają kierunek. Zablokowana trasa jest
wyznaczana ponownie, także gdy przejście blokują inne jednostki; niedostępny
cel jest okresowo sprawdzany ponownie. Lot sterowany ręcznie (gdy tryb TPP
jest włączony) uwzględnia wysokość przeszkód.

Budowa statków zużywa zasoby: statek wydobywczy kosztuje 20 stali i 5 wodoru,
a okręt bojowy 40 stali i 10 wodoru. Bot rozbudowuje wydobycie przy niskich
zapasach i dopasowuje liczbę okrętów bojowych do floty gracza.

Testy ruchu: `npm test`\
Budowanie aplikacji: `npm run build`

![Podgląd](view.jpg)