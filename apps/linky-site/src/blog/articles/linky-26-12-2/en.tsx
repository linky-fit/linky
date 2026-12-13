import { DemoFigure, FigureRow, Heading, Paragraph, Term } from "../../prose";

export function Body() {
  return (
    <>
      <Paragraph>
        Mia says the tart turned out perfectly. Her smoke alarm disagrees. On
        iOS and Android, hold the message, slide your finger up to 😂 and let
        go. To reply instead, slide down to <Term>Reply</Term>. Your finger
        stays on the screen the whole time.
      </Paragraph>
      <Paragraph>
        Conversations open faster, and the message field moves with the
        keyboard. Read a message on your laptop and it stays read on your phone.
        Notifications now show the sender and the message, grouped by
        conversation. Your phone decrypts the message.
      </Paragraph>
      <Heading>Put your profile on an NFC tag</Heading>
      <Paragraph>
        Want a business card people can tap? Open your profile on an NFC-capable
        iPhone or Android phone, tap <Term>Write to tag</Term> and hold the tag
        against your phone. Anyone who taps the tag can open your profile in
        Linky or preview it in a browser.
      </Paragraph>
      <FigureRow>
        <DemoFigure
          screen="message-hold"
          caption="Hold a message, slide to an emoji and let go to react."
        />
        <DemoFigure
          screen="nfc-profile"
          caption="Write your profile link to an NFC tag on Android."
        />
      </FigureRow>
      <Paragraph>
        You can also write a Cashu token to a tag. On Android, tapping a tag
        with a contact, a token or a login link opens Linky.
      </Paragraph>
      <Heading>Pay while the fee estimate loads</Heading>
      <Paragraph>
        When you confirm a Lightning invoice, you can tap <Term>Pay</Term> right
        away. You can still wait to see the estimate, but even if it never
        arrives, the button works. Linky also pays Cashu payment requests from
        Macadamia and other wallets that use NUT-26.
      </Paragraph>
      <Heading>What happens when you update?</Heading>
      <Paragraph>
        On Android you stay signed in. Your contacts, conversations and wallet
        sync back without you having to enter your recovery seed. On both phone
        platforms, <Term>Advanced</Term> in Settings shows the version you’re
        running separately from the channel for future updates. Linky warns you
        before you switch to Nightly.
      </Paragraph>
    </>
  );
}
