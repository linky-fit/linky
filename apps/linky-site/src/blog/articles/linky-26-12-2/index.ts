import type { Article } from "../../article";
import { dejv } from "../../authors";

export const article: Article = {
  publishedOn: "2026-12-13",
  author: dejv,
  cover: "/blog/linky-26-12-2/cover.jpg",
  translations: {
    en: {
      title:
        "Linky 26.12.2 – react in one gesture and write your profile to an NFC tag",
      description:
        "Hold a message and slide to react, write your profile to an NFC tag, and pay a Lightning invoice while the fee estimate is still loading.",
      coverAlt:
        "A reaction under a message and a Linky profile with the option to write it to an NFC tag",
      body: `
Mia says the tart turned out perfectly. Her smoke alarm disagrees. On iOS and Android, hold the message, slide your finger up to 😂 and let go. To reply instead, slide down to {{Reply}}. Your finger stays on the screen the whole time.
Conversations open faster, and the message field moves with the keyboard. Read a message on your laptop and it stays read on your phone. Notifications now show the sender and the message, grouped by conversation. Your phone decrypts the message.
## Put your profile on an NFC tag
Want a business card people can tap? Open your profile on an NFC-capable iPhone or Android phone, tap {{Write to tag}} and hold the tag against your phone. Anyone who taps the tag can open your profile in Linky or preview it in a browser.
@row
@demo message-hold | Hold a message, slide to an emoji and let go to react.
@demo nfc-profile | Write your profile link to an NFC tag on Android.
@end
You can also write a Cashu token to a tag. On Android, tapping a tag with a contact, a token or a login link opens Linky.
## Pay while the fee estimate loads
When you confirm a Lightning invoice, you can tap {{Pay}} right away. You can still wait to see the estimate, but even if it never arrives, the button works. Linky also pays Cashu payment requests from Macadamia and other wallets that use NUT-26.
## What happens when you update?
On Android you stay signed in. Your contacts, conversations and wallet sync back without you having to enter your recovery seed. On both phone platforms, {{Advanced}} in Settings shows the version you’re running separately from the channel for future updates. Linky warns you before you switch to Nightly.`,
    },
    cs: {
      title: "Linky 26.12.2 přináší reakce jedním tahem a zápis na NFC štítky",
      description:
        "Podržte zprávu a posuňte prst na reakci, nahrajte profil na NFC štítek a zaplaťte Lightning fakturu ještě před načtením odhadu poplatku.",
      coverAlt:
        "Reakce pod zprávou a profil v Linky s možností zápisu na NFC štítek",
      body: `
Mia píše, že se jí koláč povedl. Hlásič kouře má jiný názor. Na iOS a Androidu stačí zprávu podržet, posunout prst nahoru na 😂 a pustit. Chcete radši odpovědět? Sjeďte dolů na {{Odpovědět}}. Celou dobu můžete nechat prst na displeji.
Konverzace se otevírají rychleji a pole pro zprávu se pohybuje spolu s klávesnicí. Zpráva, kterou si přečtete na počítači, zůstane přečtená i v telefonu. Oznámení se seskupují podle konverzace a ukazují jméno odesílatele i text zprávy. Zprávu dešifruje až váš telefon.
## Profil na NFC štítku
Chcete vizitku, ke které stačí přiložit telefon? Na iPhonu nebo telefonu s Androidem a podporou NFC otevřete svůj profil, klepněte na {{Nahrát na tag}} a přiložte štítek k telefonu. Linky na něj zapíše odkaz na váš profil. Po přiložení telefonu si ho druhý člověk může otevřít v Linky nebo prohlédnout v prohlížeči.
@row
@demo message-hold | Podržte zprávu, posuňte prst na emoji a pusťte.
@demo nfc-profile | Zápis odkazu na profil na NFC štítek na Androidu.
@end
Na štítek můžete nahrát i Cashu token. Na Androidu přiložením telefonu ke štítku s kontaktem, tokenem nebo přihlašovacím odkazem otevřete Linky.
## Platba bez čekání na odhad poplatku
Při potvrzování Lightning faktury můžete na {{Zaplatit}} klepnout rovnou. Na odhad poplatku si klidně počkejte, ale tlačítko funguje, i když odhad nedorazí. Linky nově zaplatí také Cashu žádosti o platbu z Macadamie a dalších peněženek, které používají NUT-26.
## Co se stane po aktualizaci?
Na Androidu zůstanete přihlášení. Kontakty, konverzace i peněženka se obnoví ze synchronizace, aniž byste museli zadávat obnovovací seed. Na obou platformách v pokročilém nastavení zvlášť uvidíte, kterou verzi právě používáte a odkud vám přijdou další aktualizace. Před přechodem na Nightly vás Linky upozorní na rizika.`,
    },
  },
};
