import type { Article } from "../../article";
import { hynek } from "../../authors";

export const article: Article = {
  publishedOn: "2026-10-01",
  author: hynek,
  cover: "/blog/how-to-get-people-to-use-bitcoin/cover.jpg",
  translations: {
    en: {
      title: "How to Get People to Use Bitcoin",
      description:
        "Adoption isn’t an optional bonus but a fundamental condition for bitcoin to actually be useful. What I’ve tried over the years, why onboarding merchants isn’t enough, and how proxy payments in Linky let you pay with bitcoin almost anywhere.",
      coverAlt: "The landlord of the Zlaté sele pub behind the bar",
      body: `
For many years, I’ve been trying to figure out how to get bitcoin into people’s hands. Even long-time bitcoiners often don’t want to pay with bitcoin. At best, they slowly accumulate it, and they don’t really feel like they’re missing anything. They buy it on exchanges, pay fees, expose their personal information, and need a third party’s blessing for every transaction.
I sometimes hear people say that bitcoin doesn’t need anyone and that, on the contrary, we need bitcoin. I see it a little differently. To me, bitcoin is something like a living organism. I consider its creation to be an event almost as rare as the emergence of life itself. But for bitcoin to truly live and serve us as better money, I believe it needs users.
With every transaction, a new connection is created or an existing one is strengthened. Users gradually get better at securing their bitcoin, demand better tools, and bitcoin becomes more resilient.
That’s why I don’t think adoption is some kind of optional bonus. **Adoption is a fundamental condition for bitcoin to actually be useful.**
## I tried various approaches
I liked the idea of [bringing bitcoin directly into Signal](https://stacker.news/items/85702), for example. But Signal still hasn’t added bitcoin support, and I’m afraid there simply isn’t enough incentive for them to do so anytime soon.
Years ago, I also created [an app that allowed people to load bitcoin onto an NFC card](https://stacker.news/items/117623) and pass it around much like cash. Technically, it worked. But there wasn’t enough interest. It was a nice project, but it didn’t solve a real problem for people.
Later, I also looked into [why even bitcoiners themselves often don’t want to pay with bitcoin](https://stacker.news/items/210830).
## It’s not enough to let merchants accept bitcoin
In the meantime, I onboarded dozens of businesses and bitcoiners locally.
Most of them were just isolated points on a map. A business started accepting bitcoin, but nobody actually paid with it. Eventually, the merchant forgot how to accept a bitcoin payment or what to do with the bitcoin they received.
It wasn’t until about a year ago that I managed to partially break through this problem.
I onboarded [another business](https://stacker.news/items/1584550) simply because we went there regularly. And to this day, every week we come there in a changing group of people, with everyone paying in bitcoin.
@figure /blog/how-to-get-people-to-use-bitcoin/zlate-sele.jpg | 1086 | 1309 | The landlord of the Zlaté sele pub with a schnitzel and a beer
The pub owner didn’t want bitcoin at all in the beginning. What matters to him is us as customers who come to his pub because of bitcoin. In the end, a merchant will accept pretty much any form of payment. What’s more important is finding people who are willing to pay with bitcoin.
Here, we use bitcoin also as a filter for finding interesting people. Anyone willing to pay with bitcoin is kind of open-minded, and it’s a pleasure to get to know them over a regular lunch.
## I don’t want to depend on a single app again
Over the years, I’ve recommended various wallets and tools to people. Some of them eventually disappeared.
The custodial version of Wallet of Satoshi, which was the most popular one, stopped working. Alza, the largest retailer in the Czech Republic and one of the first major merchants to accept bitcoin, started requiring additional administrative steps when paying with bitcoin. Qerko, which allowed bitcoin payments at around 1,000 businesses, removed bitcoin support.
At first, this was pretty discouraging. It was the end of 2025, and at the same time the price of bitcoin dropped significantly. I had to figure out what to do with the dozens of people I had introduced to a particular app, which was now no longer going to work for them.
I felt a little trapped. With every app, there was a risk that I would have to repeat the whole migration process again at any time.
But in January 2026, it also seemed to me that AI models had improved significantly, so I decided to try building my own wallet. One that I had been carrying around in my head for years.
## Linky
Linky is a bitcoin wallet and, at the same time, a communication layer for the people you want to use bitcoin with.
You can add your contacts, send them messages and bitcoin. You can pay any Lightning invoice. You can load bitcoin in the form of Cashu tokens onto an NFC card or send it to someone in a message — even to someone who doesn’t use Linky at all.
@figure /blog/how-to-get-people-to-use-bitcoin/linky-wallet.png | 1377 | 1508 | The Linky wallet on a phone
But I’m also trying to build a certain degree of antifragility into it.
From the beginning, I’ve been building Linky so that the app doesn’t depend on a particular operator. There are already other instances running on different domains. If my instance stopped working tomorrow, the network wouldn’t necessarily have to disappear with it.
We achieve this through a combination of three decentralized technologies:
- **Cashu** for bitcoin,
- **Nostr** for communication,
- **Evolu** for data storage.
We use several other interesting technologies as well, but I don’t want to get into the technical details here. There are now six other developers working on Linky. One of them is a close friend of mine who has been improving the app very intensively, primarily on the technical side.
What started as a funny vibecoded app is gradually becoming a serious project.
Around 250 people are currently testing Linky in the local group, and several hundred more users are using it.
## Individuals
People use Linky because they like it.
Thanks to its simplicity and steadily increasing reliability, it is gradually becoming the primary bitcoin wallet for many people.
**However, most people still don’t actually need a lightning wallet.** 😢
You can build a great wallet. You can onboard merchants. You can explain the benefits of bitcoin to people. But if they have no reason to use bitcoin, all of those things will remain just flashes of activity.
## Proxy payments
Recently, however, we managed to create a feature that I think can at least partially solve this problem. We call it **proxy payments**.
In the Czech Republic, people increasingly use QR codes for bank transfers. You can find them in online shops as well as physical stores.
For users, this is still somewhat less convenient than paying by card, but merchants love it because they don’t have to pay card-network fees.
Today, I can pay with bitcoin at any of these businesses. No fees and no KYC.
I scan the payment QR code using Linky - just as if I were paying a lightning invoice. Linky offers me the option to send the payment request to my contacts.
I select several friends and send them the offer.
Whoever accepts it first receives the payment details from the QR code. They pay the merchant from their bank account, and I send them sats in return.
@video https://www.youtube-nocookie.com/embed/9zRPQu2SOec | Proxy payments in Linky
## Is it worth the effort?
Maybe this sounds like a pointless detour. Why would I ask someone else to pay by bank transfer on my behalf when I could simply pay myself?
For me, it’s useful because I don’t have to hold fiat that is losing value.
For my friends, it’s useful because they don’t have to use an exchange, pay fees, or expose their personal information. They acquire bitcoin in an interactive way — usually in small amounts.
As a side benefit for everyone, there is the more abstract fact that you are building the bitcoin network and thereby helping ensure that you’ll be able to use bitcoin in the future as well.
To use proxy payments comfortably, you need roughly two or three people. Most payments are completed within two minutes. It’s not as direct or fast as paying by card, but it works surprisingly well.
Linky is showing people new ways to use bitcoin.
**Come help us test and build our shared bitcoin network. 🙏**`,
    },
    cs: {
      title: "Jak přimět lidi používat bitcoin",
      description:
        "Adopce není bonus navíc, ale základní podmínka, aby bitcoin skutečně sloužil. Co jsem za roky zkoušel, proč nestačí onboardovat obchodníky a jak proxy platby v Linky umožňují platit bitcoinem téměř kdekoliv.",
      coverAlt: "Hostinský ze Zlatého Selete za výčepem",
      body: `
Mnoho let se snažím přijít na to, jak dostat bitcoin mezi lidi. Ani dlouholetí bitcoineři často nechtějí platit bitcoinem. V lepším případě si ho pomalu hromadí a vlastně jim nic moc nechybí. Nakupují na burzách s poplatky a vystavují své osobní údaje. Ke každé transakci potřebují požehnání třetí strany.
Občas slýchám, že bitcoin nikoho nepotřebuje a že naopak my potřebujeme bitcoin. Já to ale vnímám trochu jinak. Bitcoin je pro mě něco jako živý organismus. Jeho vznik považuji za podobně vzácnou událost, jako je samotný vznik života. Aby ale bitcoin skutečně žil a sloužil nám jako lepší peníze, potřebuje podle mě uživatele.
S každou transakcí vzniká nová vazba nebo se posiluje ta stávající. Uživatelé se postupně zlepšují v zabezpečení bitcoinu, poptávají vylepšení nástrojů a bitcoin se stává odolnějším.
Proto si myslím, že adopce není nějaký bonus navíc. Adopce je základní podmínkou, aby bitcoin skutečně sloužil.
## Zkoušel jsem různé cesty
Líbila se mi například myšlenka [dostat bitcoin přímo do Signalu](https://stacker.news/items/85702). Signal ale podporu bitcoinu stále nepřidal a obávám se, že k tomu ani v dohledné době nebude mít dostatečný důvod.
Před lety jsem také vytvořil [aplikaci, která umožňovala nahrát bitcoin na NFC kartu](https://stacker.news/items/117623) a předávat ji podobně jako hotovost. Technicky to fungovalo. Ale nebyl o to dostatečný zájem. Byl to hezký projekt, jenže lidem neřešil žádný skutečný problém.
Později jsem zkoumal i to, [proč bitcoinem často nechtějí platit ani samotní bitcoineři](https://stacker.news/items/210830).
## Nestačí umožnit obchodníkovi přijímat bitcoin
Mezitím jsem lokálně onboardoval vyšší desítky podniků a bitcoinerů.
Většinou to ale byly jen jednotlivé body na mapě. Podnik začal přijímat bitcoin, ale nikdo v něm bitcoinem neplatil. Obchodník po čase zapomněl, jak platbu přijmout nebo co s přijatým bitcoinem dělat.
Až před rokem se mi podařilo tento problém částečně prolomit. Onboardoval jsem [jeden další podnik](https://stacker.news/items/1584550) jednoduše proto, že jsem tam pravidelně chodil. A dodnes tam každý týden přijdeme v proměnlivé skupině lidí, kde ale všichni platí bitcoinem.
@figure /blog/how-to-get-people-to-use-bitcoin/zlate-sele.jpg | 1086 | 1309 | Hostinský ze Zlatého Selete s řízkem a pivem
Hostinský bitcoin původně vůbec nechtěl. Zajímaví jsme pro něj my jako zákazníci, kteří díky bitcoinu chodí právě k němu. Obchodník přijme ve výsledku jakoukoliv formu platby. Důležitější je najít lidi, kteří jsou ochotní bitcoinem platit. Zde to používáme jako filtr zajímavých lidí. Každý, kdo je ochotný platit bitcoinem, má svým způsobem otevřenou mysl a je radost se s ním na pravidelném obědě poznat.
## Nechci znovu záviset na jedné aplikaci
V průběhu let jsem lidem doporučoval různé peněženky a nástroje. Některé z nich ale postupně skončily.
V Česku přestala fungovat custodial verze Wallet of Satoshi, která byla nejvíce oblíbená. Alza jako největší obchodník v Čechách, který zároveň mezi prvními začal přijímat bitcoin, začala při platbě bitcoinem vyžadovat další administrativu. Qerko, které umožňovalo přijímat bitcoin cca v 1000 podnicích, podporu bitcoinu odstranilo.
Nejdřív mě to celkem srazilo. Bylo to koncem roku 2025 a ve stejné době výrazně klesla i cena bitcoinu. A já musel řešit, co udělám s desítkami lidí, kterým jsem ukázal nějakou aplikaci a nyní jim nebude fungovat. Cítil jsem se trochu v pasti. U každé aplikace hrozilo, že takový přesun budu muset kdykoliv zase opakovat.
Bitcoin přece nemá být závislý na tom, jestli jedna firma bude ochotná provozovat konkrétní aplikaci. V lednu 2026 mi ale také přišlo, že se výrazně zlepšily AI modely, a tak jsem zkusil vytvořit vlastní peněženku. Takovou, kterou jsem nosil v hlavě roky.
## Linky
@figure /blog/how-to-get-people-to-use-bitcoin/linky-wallet.png | 1377 | 1508 | Peněženka Linky na telefonu
[Linky](https://linky.fit/) je bitcoinová peněženka a zároveň komunikační vrstva pro lidi, mezi kterými chcete bitcoin používat. Můžete si v ní přidat své kontakty, posílat jim zprávy i bitcoin. Zaplatíte jakoukoliv lightning fakturu. Bitcoin ve formě Cashu tokenu můžete nahrát na NFC kartu nebo ho poslat někomu ve zprávě – a to i člověku, který Linky vůbec nepoužívá.
Snažím se ale také o určitou antifragilitu. Linky stavím od začátku tak, aby aplikace nebyla závislá na konkrétním provozovateli. Už dnes existují její další instance na jiných doménách. Kdyby moje instance zítra přestala fungovat, síť tím nemusí skončit.
Pomáhá nám v tom kombinace tří decentralizovaných technologií:
- Cashu pro bitcoin,
- Nostr pro komunikaci,
- Evolu pro uchování dat.
Používáme i další zajímavé technologie, ale nechci teď zabíhat do technických detailů.
Na Linky se dnes podílí dalších šest vývojářů. Jeden z nich je můj kamarád David Novák, který aplikaci vylepšuje velmi intenzivně – primárně po technické stránce. Ze srandovní vibecodované aplikace se postupně stává seriózní projekt. V lokální skupině Linky testuje zhruba 250 lidí a používá ji i nižší stovky dalších uživatelů.
## Jednotlivci
Lidé Linky používají, protože se jim líbí. Pro svoji jednoduchost a zároveň rostoucí spolehlivost se pro mnoho lidí postupně stává hlavní bitcoinovou peněženkou.
Nicméně většina lidí pořád žádnou lightning peněženku nepotřebuje.
Můžete vytvořit skvělou peněženku. Můžete onboardovat obchodníky. Můžete vysvětlovat lidem výhody bitcoinu. Ale pokud nemají důvod bitcoin používat, budou to pořád jen záblesky.
## Proxy platby
Nedávno se nám ale podařilo vytvořit funkci, která podle mě může tenhle problém alespoň částečně řešit. Říkáme jí proxy platby.
V Česku lidé stále častěji používají QR kódy pro bankovní převody. Najdete je v e-shopech i ve fyzických obchodech. Pro uživatele je to zatím trochu méně pohodlné než placení kartou, ale obchodník je moc rád, že nemusí platit poplatky karetním společnostem.
Bitcoinem dnes můžu zaplatit ve kterémkoliv z takových obchodů. Bez poplatků a bez KYC. Naskenuji platební QR kód pomocí Linky – stejně jako kdybych chtěl platit lightning fakturu. Linky nabídne platbu mým kontaktům. Vyberu několik přátel a odešlu jim nabídku.
Kdo ji první přijme, dostane platební údaje z QR kódu. Zaplatí podniku ze svého bankovního účtu a já mu za to pošlu saty.
@video https://www.youtube-nocookie.com/embed/9zRPQu2SOec | Proxy platby v Linky
## Tolik práce, přitom taková…
Možná to zní jako zbytečná oklika. Proč bych měl někoho žádat, aby za mě zaplatil bankovním převodem, když to můžu prostě zaplatit sám?
Pro mě je to užitečné, protože nemusím držet fiat, který ztrácí hodnotu. Pro mé přátele je to užitečné, protože nemusí používat burzu, platit poplatky a vystavovat svoje osobní údaje. Získají bitcoin interaktivním způsobem – obvykle po malých částkách. Jako vedlejší bonus pro všechny je ten abstraktní fakt, že budujete bitcoinovou síť a tím si zajišťujete možnost použití bitcoinu i v budoucnu.
Pro pohodlné používání proxy platby vám stačí odhadem dva nebo tři lidi. Většina plateb je vyřešená do dvou minut. Není to tak přímé a rychlé jako platba kartou, ale slouží to velmi dobře.
Linky ukazuje lidem nové možnosti, jak bitcoin používat. Vyzkoušejte ji na [linky.fit](https://linky.fit/) a pojďte nám pomoct s testováním a budováním naší společné bitcoinové sítě. 🙏`,
    },
  },
};
