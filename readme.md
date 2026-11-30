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
a okręt bojowy 40 stali i 10 wodoru. Bot rozwija wydobycie i flotę,
reaguje na zaobserwowane zagrożenia, a mając co najmniej trzy okręty bojowe
przeszukuje mapę. Zapamiętuje ostatnie pozycje wrogich statków, ale nie zna
ich aktualnego położenia poza zasięgiem obserwacji.

Pociski lecą po prostym torze i zadają obrażenia dopiero przy kolizji z wrogą
jednostką lub budynkiem. Mogą trafić inny wrogi cel albo minąć poruszający
się statek; po przebyciu maksymalnego dystansu znikają. Ten sam mechanizm
kolizji może w przyszłości obsługiwać torpedy.

Testy ruchu: `npm test`\
Budowanie aplikacji: `npm run build`

![Podgląd](view.jpg)