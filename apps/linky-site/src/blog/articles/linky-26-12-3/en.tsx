import { DemoFigure, FigureRow, Heading, Paragraph, Term } from "../../prose";

export function Body() {
  return (
    <>
      <Paragraph>
        Mia sent her half of the concert tickets, 2100 sat from a Cashu mint you
        have never used. Tap <Term>Review token</Term> to see who paid you and
        how much, then tap the mint name to see which contacts trust it and how
        people rated it on Nostr. Anyone can post a rating, so take the stars
        with a grain of salt.
      </Paragraph>
      <Paragraph>
        Payments from a new mint stay outside your balance until you decide.
        Pick <Term>Trust this mint</Term> to keep the funds there, or{" "}
        <Term>Always swap to default mint</Term> to move this payment and future
        ones from that mint over. Decide later in <Term>Wallet</Term> under{" "}
        <Term>Payments from new mints</Term>.
      </Paragraph>
      <Paragraph>
        Linky shares your trusted mints with your contacts by default. To keep
        your list private, open <Term>Mints</Term> and turn off{" "}
        <Term>Share trusted mints with contacts</Term>. You can now request
        Cashu before choosing a default mint, and add one later when you want
        Lightning. Hold funds at several mints? Use <Term>Send from</Term> to
        choose which mint pays.
      </Paragraph>
      <FigureRow>
        <DemoFigure
          screen="mint-review"
          caption="Mia sends 2100 sat for concert tickets. Tap to review the mint and see who trusts it."
        />
        <DemoFigure
          screen="pin-conversation"
          caption="Swipe right on the Saturday bike ride group to pin it above the others."
        />
      </FigureRow>
      <Heading>Group conversations for everyone</Heading>
      <Paragraph>
        Anyone can now start a group conversation. Open + and tap the two people
        at the top. Rename the group under <Term>Participants</Term>. Inside,
        send encrypted photos, reply, edit, react and see who read your message.
        Swipe right on any conversation, like your Saturday bike ride group, to
        pin it under <Term>Pinned</Term> across all your devices.
      </Paragraph>
      <Heading>Share from other apps and use the keyboard</Heading>
      <Paragraph>
        On Android, share text, links, photos and PDFs from other apps straight
        to a contact in Linky. On a computer, press ↑ in an empty field to edit
        your last message, press Esc to cancel an edit or go back a screen, and
        type payment amounts on your keyboard.
      </Paragraph>
      <Paragraph>
        Voice calls are also in this release as a very experimental option, off
        by default in <Term>Settings</Term> → <Term>Experimental</Term>.
      </Paragraph>
    </>
  );
}
