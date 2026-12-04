import { BulletList, TextLink } from "@linky-fit/ui";
import { DemoFigure, FigureRow, Heading, Paragraph, Term } from "../../prose";

export function Body() {
  return (
    <>
      <Paragraph>
        Linky 26.12.1 is out. Confirmed Lightning payments now cap the fee at
        what the dialog showed, an unresponsive mint no longer blocks your
        wallet, and conversations keep your unsent drafts where you typed them.
      </Paragraph>

      <Heading>Capped fees on confirmed Lightning payments</Heading>
      <Paragraph>
        When a Lightning invoice sits above your <Term>Auto-pay limit</Term>,
        Linky opens a confirmation dialog first. Until now you could tap{" "}
        <Term>Pay</Term> before the mint returned its fee quote, or end up
        paying more than the estimate. Now <Term>Pay</Term> waits until the mint
        quotes the fee, and the payment costs at most what the dialog shows.
      </Paragraph>
      <Paragraph>
        Paying a Lightning address is faster too. Busy wallets with long
        histories stay fast as well, because slow background writes no longer
        hold payments up.
      </Paragraph>

      <Heading>Payments keep going when a mint or connection drops</Heading>
      <Paragraph>
        If the mint holding most of your balance stops answering, Linky no
        longer blocks you. It picks another mint with enough balance and pays
        from there instead.
      </Paragraph>
      <Paragraph>
        If your connection drops in the middle of a payment, you do not need to
        run a manual restore. The sats return to your balance automatically on
        your next payment from that mint.
      </Paragraph>

      <Heading>Tidier conversations and swipeable banners</Heading>
      <Paragraph>
        When you scroll up in a long conversation, a jump-to-latest button now
        drops you straight back to the newest message and keeps the input field
        focused.
      </Paragraph>
      <Paragraph>
        Unsent drafts stay with the conversation you typed them in, instead of
        carrying over into the next contact you open. Once a payment settles,
        you can swipe its confirmation banner up to dismiss it right away.
      </Paragraph>
      <FigureRow>
        <DemoFigure
          screen="lightning-confirm"
          caption="Paying a 15,000 sat Lightning invoice. Pay waits for the mint's fee quote, caps the fee there, and returns to Wallet with a Sent banner."
        />
        <DemoFigure
          screen="chat-jump"
          caption="Jumping back to the latest message in a scrolled conversation, typing a draft, switching to another contact without carrying it over, then returning to send it."
        />
      </FigureRow>

      <Heading>Also fixed in this release</Heading>
      <BulletList
        items={[
          <>
            Pasting your own nsec as a custom identity keeps the Lightning
            address its profile already has.
          </>,
          <>
            Warnings on payment screens, such as not having enough balance, now
            appear under the amount and no longer shift the keypad.
          </>,
          <>
            Deleting or pausing a listing also removes it for contacts who
            received it as a passed-on listing.
          </>,
          <>
            Pasting an invoice on the <Term>Receive</Term> screen no longer
            starts a payment.
          </>,
          <>
            Lightning invoice descriptions carrying raw LNURL metadata now show
            as plain text.
          </>,
          <>
            The Developer section in <Term>Settings</Term> is now{" "}
            <Term>Advanced</Term>, and <Term>Settings</Term>,{" "}
            <Term>Wallet</Term> and the scanner have less layout clutter.
          </>,
        ]}
      />

      <Heading>Want features earlier? Try nightly</Heading>
      <Paragraph>
        If you don't want to wait for a release, use nightly at{" "}
        <TextLink href="https://nightly.app.linky.fit">
          nightly.app.linky.fit
        </TextLink>
        . It deploys every change we merge to main and talks to the same
        production relays, mints and Evolu relays as the release. Everything in
        this post ran there first.
      </Paragraph>
      <Paragraph>Expect rough edges. When you hit one, tell us.</Paragraph>
    </>
  );
}
