// The guide: every topic of the Help page, in English and Italian. Plain data,
// no Svelte, so scripts/guide-shots.ts can read the same list to take the
// screenshots (one per topic with a `shot`, in three layouts).
//
// Text markup, kept tiny on purpose:
//   **Button**      a label exactly as it reads on screen (bold)
//   [[topic-id]]    a link to another topic, shown with that topic's title
//   a paragraph starting "1. " or "- " is a list item; neighbours join one list
//
// Button names stay in English in the Italian text too: the app is in English,
// and the guide must name what the reader actually sees.

import { routeFor, sectionFor, subTabsFor } from './navmodel';

export type Lang = 'en' | 'it';
export type Layout = 'phone' | 'tablet' | 'desktop';
export type Text = Record<Lang, string>;

/** How to photograph a topic. `focus` is a CSS selector: the element gets a
 *  red ring and is scrolled into view. `open` = [wanted, opener]: if `wanted`
 *  is not on screen, click `opener` first (forms that start closed on a phone). */
export type Shot = {
  page?: string; // defaults to the topic's page
  focus?: string;
  open?: [string, string];
  click?: string[]; // clicked in order before the picture, each optional
};

export type Topic = {
  id: string;
  page: string; // route path for "Go there" ('' = Dashboard)
  tour?: string; // id in lib/tours.ts for "Show me"
  shot?: Shot;
  keywords: string;
  title: Text;
  body: Record<Lang, string[]>;
};

export type GuideSection = { id: string; title: Text; topics: Topic[] };

const t = (id: string) => `[data-tour="${id}"]`;

export const guide: GuideSection[] = [
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'start',
    title: { en: 'Getting started', it: 'Per iniziare' },
    topics: [
      {
        id: 'welcome',
        page: '',
        shot: {},
        keywords: 'overview what is soldi how it works start first steps panoramica',
        title: { en: 'How Soldi works', it: 'Come funziona Soldi' },
        body: {
          en: [
            'Soldi keeps every euro you earn and spend in one place, sorted into your own categories. It never logs into your bank: you download a statement (a CSV file) from your bank’s website and bring it in.',
            'The routine is always the same four steps:',
            '1. **Import** a statement from your bank (the **+** tab).',
            '2. **Sort** what Soldi could not recognise, in the **Inbox**.',
            '3. **Plan**: a monthly target per category, in **Budget**.',
            '4. **Look**: the Dashboard, Net worth and Analysis show where you stand.',
            'The first time, set up in this order: [[account]], [[categories]], [[import]], [[inbox]]. Each step takes a few minutes.',
          ],
          it: [
            'Soldi raccoglie in un solo posto ogni euro che guadagni e che spendi, diviso nelle tue categorie. Non entra mai nella tua banca: scarichi un estratto conto (un file CSV) dal sito della banca e lo carichi qui.',
            'La routine è sempre la stessa, in quattro passi:',
            '1. **Importa** un estratto conto della banca (la scheda **+**).',
            '2. **Smista** quello che Soldi non ha riconosciuto, nella **Inbox**.',
            '3. **Pianifica**: un obiettivo mensile per categoria, in **Budget**.',
            '4. **Guarda**: Dashboard, Net worth e Analysis ti dicono a che punto sei.',
            'La prima volta, procedi in quest’ordine: [[account]], [[categories]], [[import]], [[inbox]]. Ogni passo richiede pochi minuti.',
          ],
        },
      },
      {
        id: 'account',
        page: 'accounts',
        tour: 'account',
        shot: { focus: t('account-form'), open: [t('account-form'), t('account-add')] },
        keywords: 'account bank cash card savings opening balance add conto banca contanti saldo iniziale',
        title: { en: 'Add your accounts', it: 'Aggiungi i tuoi conti' },
        body: {
          en: [
            'An account is any place your money sits: your bank account, a savings account, an investment account, the cash in your wallet, a credit card.',
            '1. Press **＋ add** (on a computer the form may already be open).',
            '2. Give it a name you recognise (“N26”, “Cash”) and pick its **type**. A credit card or a loan is a **liability**: its balance is money you owe.',
            '3. **Opening balance**: what the account held just before the first transaction you will import. If you don’t know it, leave 0: [[reconcile]] fixes it later in one step.',
            '4. **Interest % p.a.** only for an account that pays interest. See [[interest]].',
            '5. Press **Add account**.',
            'Make a **Cash** account even if you rarely use cash: cash withdrawals from the bank need somewhere to go (see [[transfer]]).',
            'Balances are never typed in: Soldi always adds up the opening balance and every transaction, so they can’t drift.',
          ],
          it: [
            'Un conto è qualsiasi posto in cui stanno i tuoi soldi: il conto in banca, un conto di risparmio, un conto titoli, i contanti nel portafoglio, una carta di credito.',
            '1. Premi **＋ add** (sul computer il modulo può essere già aperto).',
            '2. Dagli un nome che riconosci (“N26”, “Contanti”) e scegli il **tipo**. Una carta di credito o un prestito è una **liability** (passività): il suo saldo è denaro che devi.',
            '3. **Opening balance** (saldo iniziale): quanto c’era sul conto subito prima della prima transazione che importerai. Se non lo sai lascia 0: [[reconcile]] lo sistema dopo in un passo.',
            '4. **Interest % p.a.** solo per un conto che paga interessi. Vedi [[interest]].',
            '5. Premi **Add account**.',
            'Crea un conto **Cash** (contanti) anche se li usi poco: i prelievi al bancomat devono finire da qualche parte (vedi [[transfer]]).',
            'I saldi non si scrivono mai a mano: Soldi somma sempre il saldo iniziale e tutte le transazioni, così non possono sbagliare.',
          ],
        },
      },
      {
        id: 'categories',
        page: 'categories',
        tour: 'categories',
        shot: { focus: t('group-form') },
        keywords: 'categories groups starter taxonomy shortcode archive rename categorie gruppi',
        title: { en: 'Set up your categories', it: 'Prepara le categorie' },
        body: {
          en: [
            'Categories say what the money was for (groceries, rent, salary). They sit in **groups** (Food & drink, Home…), which the Dashboard and Analysis use to add things up.',
            'On a new install the page offers **Start with a ready-made set?**: one press loads about twenty everyday categories and a few rules. You can rename or archive any of them later, so it is the quickest start.',
            'To make your own: type a group name and press **Add group**, then add categories inside it. Each category is either an **expense** or an **income**, and it can only hold money of that kind.',
            'Next to each category:',
            '- **✎** renames it. Every past transaction follows.',
            '- **#** sets a **shortcode**, the short word you type in the Telegram bot (see [[telegram]]).',
            '- **⊘** archives it: it disappears from the pickers but its history stays. **↺** brings it back.',
            'Two categories are built in and have a special job: **advances** (money you paid for someone else, see [[advance]]) and **interest** (see [[interest]]).',
          ],
          it: [
            'Le categorie dicono a cosa sono serviti i soldi (spesa, affitto, stipendio). Stanno dentro dei **gruppi** (Food & drink, Home…), che Dashboard e Analysis usano per fare i totali.',
            'In una installazione nuova la pagina propone **Start with a ready-made set?**: con un tocco carica una ventina di categorie di tutti i giorni e alcune regole. Puoi rinominarle o archiviarle quando vuoi: è il modo più rapido di partire.',
            'Per crearne di tue: scrivi il nome di un gruppo e premi **Add group**, poi aggiungi le categorie dentro. Ogni categoria è una **expense** (spesa) o una **income** (entrata), e accetta solo movimenti di quel tipo.',
            'Accanto a ogni categoria:',
            '- **✎** la rinomina. Tutte le transazioni passate seguono.',
            '- **#** imposta uno **shortcode**, la parola breve da scrivere al bot Telegram (vedi [[telegram]]).',
            '- **⊘** la archivia: sparisce dai menu ma il suo storico resta. **↺** la riporta.',
            'Due categorie sono predefinite e hanno un compito speciale: **advances** (soldi anticipati per qualcun altro, vedi [[advance]]) e **interest** (interessi, vedi [[interest]]).',
          ],
        },
      },
      {
        id: 'import',
        page: 'import',
        tour: 'import',
        shot: { focus: t('import-file') },
        keywords: 'csv import upload bank statement file export preview duplicate profile importa estratto conto',
        title: { en: 'Import a bank statement', it: 'Importa un estratto conto' },
        body: {
          en: [
            'On your bank’s website (or app), export your transactions as a **CSV** file. Most banks have it under statements, transactions or “export”. Pick the dates you want; overlapping a previous file is fine.',
            '1. Open the **+** tab, the first one.',
            '2. Pick the **account** the statement belongs to.',
            '3. Choose the file and press **Preview**. Nothing is saved yet.',
            '4. The first time Soldi meets a bank’s file it may ask which column is which: the date (the day you spent), the amount, the payee. It remembers the answer as a **profile**, and next time the file is read without asking.',
            '5. Check the preview. Each row shows a **Type** (expense, income, or **transfer → Cash** for a cash withdrawal) and what a rule suggests as category. Change a Type if it is wrong.',
            '6. Press **Import N rows**. Rows land in the account; the ones no rule recognised wait in the [[inbox]].',
            'Importing the same rows twice is safe: rows already imported are marked **already imported** and skipped, so nothing is ever counted twice.',
          ],
          it: [
            'Dal sito (o dall’app) della tua banca esporta i movimenti come file **CSV**. Di solito è sotto estratti conto, movimenti o “esporta”. Scegli le date che vuoi; sovrapporle a un file precedente non è un problema.',
            '1. Apri la scheda **+**, la prima.',
            '2. Scegli il **conto** a cui appartiene l’estratto.',
            '3. Scegli il file e premi **Preview**. Ancora non viene salvato nulla.',
            '4. La prima volta che Soldi vede il file di una banca può chiederti che cosa c’è in ogni colonna: la data (il giorno della spesa), l’importo, il beneficiario. Ricorda la risposta come **profilo**, e la volta dopo legge il file senza chiedere.',
            '5. Controlla l’anteprima. Ogni riga ha un **Type** (expense, income, o **transfer → Cash** per un prelievo) e la categoria suggerita da una regola. Correggi il Type se è sbagliato.',
            '6. Premi **Import N rows**. Le righe entrano nel conto; quelle che nessuna regola ha riconosciuto aspettano nella [[inbox]].',
            'Importare due volte le stesse righe non fa danni: quelle già presenti sono segnate **already imported** e saltate, quindi niente viene mai contato due volte.',
          ],
        },
      },
      {
        id: 'inbox',
        page: 'inbox',
        tour: 'inbox',
        shot: { focus: t('inbox-category') },
        keywords: 'inbox categorize uncategorized sort triage rule smistare categorizzare',
        title: { en: 'Sort the Inbox', it: 'Smista la Inbox' },
        body: {
          en: [
            'Every transaction without a category waits in the Inbox. Its number shows on the Transactions tab, so you see at a glance when there is something to sort.',
            '- Pick a category in the row: the row leaves the Inbox.',
            '- **＋rule** does the same and teaches Soldi: “rows containing [word] → this category”, optionally renaming the payee to something readable. Next time the same shop arrives, it is sorted by itself. See [[rules]].',
            '- **✎** renames the payee (bank descriptions are often cryptic; the original stays under **ⓘ**).',
            '- **✂** splits one payment across several categories: see [[split]].',
            '- **↩** (on money coming in) marks it as a refund or a repayment: see [[refund]].',
            '**Re-apply rules** runs every rule again on the Inbox, useful after you have added a few.',
            'A good habit: sort the Inbox right after each import. It takes a minute once your rules have learned your usual shops.',
          ],
          it: [
            'Ogni transazione senza categoria aspetta nella Inbox. Il numero compare sulla scheda Transactions, così vedi subito quando c’è qualcosa da smistare.',
            '- Scegli una categoria nella riga: la riga esce dalla Inbox.',
            '- **＋rule** fa lo stesso e insegna a Soldi: “righe che contengono [parola] → questa categoria”, e se vuoi rinomina il beneficiario in qualcosa di leggibile. La prossima volta lo stesso negozio viene smistato da solo. Vedi [[rules]].',
            '- **✎** rinomina il beneficiario (le descrizioni della banca sono spesso criptiche; l’originale resta sotto **ⓘ**).',
            '- **✂** divide un pagamento su più categorie: vedi [[split]].',
            '- **↩** (sui soldi in entrata) lo segna come rimborso o restituzione: vedi [[refund]].',
            '**Re-apply rules** riapplica tutte le regole alla Inbox, utile dopo averne aggiunte alcune.',
            'Una buona abitudine: smista la Inbox subito dopo ogni importazione. Quando le regole hanno imparato i tuoi negozi abituali, ci vuole un minuto.',
          ],
        },
      },
      {
        id: 'homescreen',
        page: 'device',
        keywords: 'home screen app install iphone ipad android sign in code device schermata home codice',
        title: { en: 'Use it like an app, on every device', it: 'Usala come un’app, su ogni dispositivo' },
        body: {
          en: [
            'Soldi is a website that behaves like an app. Put it on your home screen and it opens full-screen with its own icon:',
            '- **iPhone / iPad** (Safari): Share button → **Add to Home Screen**.',
            '- **Android** (Chrome): ⋮ menu → **Add to Home screen** or **Install app**.',
            '- **Computer**: a bookmark is enough.',
            'On each new device you type your setup code once; then the device stays signed in for a year, renewed every time you use it. On iPhone and iPad the home-screen app counts as its own device, so it asks for the code once more.',
            'The layout follows the screen: tabs along the top on a computer or iPad, two side strips on a phone. This guide shows the pictures for the layout you pick at the top.',
          ],
          it: [
            'Soldi è un sito che si comporta come un’app. Mettilo nella schermata Home e si apre a tutto schermo con la sua icona:',
            '- **iPhone / iPad** (Safari): tasto Condividi → **Aggiungi alla schermata Home**.',
            '- **Android** (Chrome): menu ⋮ → **Aggiungi a schermata Home** o **Installa app**.',
            '- **Computer**: basta un segnalibro.',
            'Su ogni nuovo dispositivo scrivi il codice di accesso una volta; poi il dispositivo resta collegato per un anno, e il periodo si rinnova a ogni uso. Su iPhone e iPad l’app nella schermata Home conta come un dispositivo a sé, quindi chiede il codice un’altra volta.',
            'L’impaginazione segue lo schermo: schede in alto su computer e iPad, due strisce laterali sul telefono. Questa guida mostra le immagini per l’impaginazione che scegli in alto.',
          ],
        },
      },
    ],
  },

  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'routine',
    title: { en: 'Everyday use', it: 'Uso di tutti i giorni' },
    topics: [
      {
        id: 'transactions',
        page: 'transactions',
        shot: { focus: 'input[type="search"]' },
        keywords: 'transactions list search filter period sort group bulk find cerca filtri transazioni',
        title: { en: 'Find and browse transactions', it: 'Cerca e sfoglia le transazioni' },
        body: {
          en: [
            '**Transactions → All** lists every row of every account, newest first.',
            '- **Search** looks in the payee, the bank’s description and your notes.',
            '- The **period**: one **Month** (← → to move), **Last 30 days**, **Last 90 days**, **This year**, **All time** or **Custom…** dates.',
            '- **Filters** (on a phone, the **filters** button): account, category, direction (expenses, income, transfers), excluded rows, and grouping by day or month.',
            '- Click the **Date** or **Amount** heading to sort by it.',
            '- The line above the list shows how many rows match and their totals. Transfers, excluded rows, advances and refunds are left out of those totals, exactly as on the Dashboard.',
            '**Many rows at once:** tick the boxes on the left (or **all**), pick a category in the bar that appears and press **Apply**.',
            'Small labels on a row tell you what it is: **split**, **excluded**, **advance**, **↩ offset**, or how much of an advance is **still owed**.',
            'Tip: a category name on the Dashboard or in Analysis opens this list already filtered to it.',
          ],
          it: [
            '**Transactions → All** elenca ogni riga di ogni conto, dalla più recente.',
            '- **Search** cerca nel beneficiario, nella descrizione della banca e nelle tue note.',
            '- Il **periodo**: un mese (**Month**, ← → per spostarti), **Last 30 days**, **Last 90 days**, **This year**, **All time** o date a scelta (**Custom…**).',
            '- I **filtri** (sul telefono, il pulsante **filters**): conto, categoria, direzione (spese, entrate, trasferimenti), righe escluse, e raggruppamento per giorno o per mese.',
            '- Tocca l’intestazione **Date** o **Amount** per ordinare.',
            '- La riga sopra l’elenco dice quante righe corrispondono e i loro totali. Trasferimenti, righe escluse, anticipi e rimborsi restano fuori da quei totali, esattamente come nella Dashboard.',
            '**Tante righe insieme:** spunta le caselle a sinistra (o **all**), scegli una categoria nella barra che compare e premi **Apply**.',
            'Le piccole etichette su una riga dicono cos’è: **split**, **excluded**, **advance**, **↩ offset**, o quanto di un anticipo è ancora dovuto (**still owed**).',
            'Suggerimento: il nome di una categoria nella Dashboard o in Analysis apre questo elenco già filtrato.',
          ],
        },
      },
      {
        id: 'edit',
        page: 'transactions',
        shot: { open: ['button[aria-label="Edit"]', 'table.tx tbody tr:not(.grouphead):not(.expand)'], focus: 'button[aria-label="Edit"]' },
        keywords: 'edit change delete date amount payee notes account modifica elimina',
        title: { en: 'Change or delete a transaction', it: 'Modifica o elimina una transazione' },
        body: {
          en: [
            'At the end of each row (on a phone or an upright iPad, tap the row first to show its buttons):',
            '- **✎** edits the date, account, payee, notes and amount. **save** or Enter to keep it, **cancel** to drop it.',
            '- The category is changed right in the row, at any time.',
            '- **✕** deletes the row.',
            'Rows that belong together move together: changing the date or account of one part of a split moves every part, and changing one side of a transfer moves both sides.',
            'A row created by a recurring item keeps its date; edit the recurring item instead (see [[recurring]]).',
            'You don’t need to delete a row that came twice from the bank: importing never creates duplicates (see [[import]]). If a row should simply not count, [[exclude]] it rather than deleting it, so the account balance stays right.',
          ],
          it: [
            'Alla fine di ogni riga (sul telefono o su un iPad in verticale, tocca prima la riga per far comparire i pulsanti):',
            '- **✎** modifica data, conto, beneficiario, note e importo. **save** o Invio per tenere, **cancel** per annullare.',
            '- La categoria si cambia direttamente nella riga, quando vuoi.',
            '- **✕** elimina la riga.',
            'Le righe che vanno insieme si spostano insieme: cambiando data o conto di una parte di uno split si spostano tutte le parti, e cambiando un lato di un trasferimento si spostano entrambi.',
            'Una riga creata da una voce ricorrente tiene la sua data; modifica invece la voce ricorrente (vedi [[recurring]]).',
            'Non serve eliminare una riga arrivata due volte dalla banca: l’importazione non crea mai doppioni (vedi [[import]]). Se una riga semplicemente non deve contare, usa [[exclude]] invece di eliminarla, così il saldo del conto resta giusto.',
          ],
        },
      },
      {
        id: 'cash',
        page: 'transactions',
        tour: 'cash',
        shot: { focus: t('tx-add-form'), open: [t('tx-add-form'), t('tx-add')] },
        keywords: 'cash add manual transaction expense income enter contanti aggiungi a mano',
        title: { en: 'Add a transaction by hand', it: 'Aggiungi una transazione a mano' },
        body: {
          en: [
            'For what no bank file will ever show, mostly cash.',
            '1. In **Transactions**, press **+ add** (just **+** on a phone).',
            '2. Pick the date and the account (your Cash account for cash).',
            '3. **−** for money out, **+** for money in, then the amount.',
            '4. A payee, a category, a note if you like, then **Add**.',
            '**✂ Split** in the same form divides the amount over several categories before saving, and **Transfer…** moves money between two of your accounts instead (see [[transfer]]).',
            'Lots of cash? The Telegram bot is quicker from a phone: [[telegram]].',
          ],
          it: [
            'Per quello che nessun file della banca mostrerà mai, soprattutto i contanti.',
            '1. In **Transactions**, premi **+ add** (solo **+** sul telefono).',
            '2. Scegli la data e il conto (il conto Cash per i contanti).',
            '3. **−** per i soldi in uscita, **+** per quelli in entrata, poi l’importo.',
            '4. Un beneficiario, una categoria, una nota se vuoi, poi **Add**.',
            '**✂ Split** nello stesso modulo divide l’importo su più categorie prima di salvare, e **Transfer…** sposta invece soldi tra due tuoi conti (vedi [[transfer]]).',
            'Tanti contanti? Dal telefono il bot Telegram è più veloce: [[telegram]].',
          ],
        },
      },
      {
        id: 'transfer',
        page: 'transactions',
        shot: { open: [t('tx-add-form'), t('tx-add')], click: [t('tx-transfer')], focus: t('tx-transfer-form') },
        keywords: 'transfer move savings cash withdrawal atm card payment trasferimento prelievo bancomat risparmi',
        title: { en: 'Moving money between your accounts', it: 'Spostare soldi tra i tuoi conti' },
        body: {
          en: [
            'Money that moves between two of your own accounts is a **transfer**: it isn’t spending and it isn’t income. Typical transfers: a cash withdrawal (bank → Cash), money put aside (current → savings), paying off a credit card (current → card).',
            'A transfer is two rows, one in each account, linked together. It never shows in spending, budgets or the Dashboard totals, and both balances stay right.',
            '- **Cash withdrawals** are usually spotted during [[import]] (Type **transfer → Cash**). If one is missed, change its Type in the preview. The words Soldi looks for can be set in the import profile.',
            '- **By hand:** in Transactions open **+ add**, press **Transfer…**, pick from and to, the amount, then **Move**.',
            'What you then buy with the cash is the real spending: add it by hand ([[cash]]) or with [[telegram]].',
          ],
          it: [
            'I soldi che passano da un tuo conto a un altro tuo conto sono un **trasferimento**: non sono una spesa né un’entrata. Esempi tipici: un prelievo (banca → Cash), soldi messi da parte (conto corrente → risparmi), il saldo della carta di credito (conto → carta).',
            'Un trasferimento è fatto di due righe, una per conto, collegate tra loro. Non compare mai nelle spese, nei budget o nei totali della Dashboard, ed entrambi i saldi restano giusti.',
            '- **I prelievi** vengono di solito riconosciuti durante l’[[import]] (Type **transfer → Cash**). Se ne sfugge uno, cambia il suo Type nell’anteprima. Le parole che Soldi cerca si impostano nel profilo di importazione.',
            '- **A mano:** in Transactions apri **+ add**, premi **Transfer…**, scegli da quale conto e verso quale, l’importo, poi **Move**.',
            'Quello che poi compri con i contanti è la vera spesa: aggiungila a mano ([[cash]]) o con [[telegram]].',
          ],
        },
      },
      {
        id: 'rules',
        page: 'rules',
        tour: 'rules',
        shot: { focus: t('rule-form') },
        keywords: 'rules automatic pattern categorize payee rename priority test regole automatiche',
        title: { en: 'Rules: let Soldi sort for you', it: 'Regole: lascia smistare a Soldi' },
        body: {
          en: [
            'A rule says: “when the bank’s description contains this word, use this category”. Rules run on every import, so the [[inbox]] only gets what is truly new.',
            'Make one from the Inbox with **＋rule** (quickest), or on **⚙ → Rules**:',
            '1. **pattern**: a word from the bank’s description, like “netflix” or “rewe”. Upper and lower case don’t matter.',
            '2. The category it gives.',
            '3. **rename payee** (optional): a readable name to show instead of the bank’s text.',
            '4. **prio** (optional): when two rules match, the higher priority wins; on a tie, the longer pattern.',
            'Before adding a rule, type the word in **Test** to see which past transactions it would catch.',
            'Rules never change a category you picked by hand, and they only match their own kind: an expense rule never touches money coming in. **Re-apply all** runs every rule again on what is still uncategorized. The list shows how often each rule hit, and **On** pauses one without deleting it.',
          ],
          it: [
            'Una regola dice: “quando la descrizione della banca contiene questa parola, usa questa categoria”. Le regole girano a ogni importazione, così nella [[inbox]] arriva solo quello che è davvero nuovo.',
            'Creane una dalla Inbox con **＋rule** (il modo più veloce), oppure in **⚙ → Rules**:',
            '1. **pattern**: una parola della descrizione della banca, come “netflix” o “rewe”. Maiuscole e minuscole non contano.',
            '2. La categoria da assegnare.',
            '3. **rename payee** (facoltativo): un nome leggibile da mostrare al posto del testo della banca.',
            '4. **prio** (facoltativo): se due regole corrispondono vince la priorità più alta; a parità, il pattern più lungo.',
            'Prima di aggiungere una regola, scrivi la parola in **Test** per vedere quali transazioni passate prenderebbe.',
            'Le regole non cambiano mai una categoria scelta a mano, e toccano solo il loro tipo: una regola di spesa non tocca mai i soldi in entrata. **Re-apply all** riapplica tutte le regole a ciò che è ancora senza categoria. L’elenco mostra quante volte ogni regola è scattata, e **On** ne sospende una senza eliminarla.',
          ],
        },
      },
      {
        id: 'telegram',
        page: 'categories',
        keywords: 'telegram bot cash phone message shortcode quick entry messaggio contanti',
        title: { en: 'Cash by Telegram (optional)', it: 'Contanti via Telegram (facoltativo)' },
        body: {
          en: [
            'If your Soldi has the Telegram bot set up (it needs a few technical steps, see the README), you can log cash spending with a chat message the moment you pay.',
            'A message is: **amount**, a category **shortcode**, then any description.',
            '- `12,50 dine pizza with Anna` is an expense of 12,50 in the category with shortcode “dine”.',
            '- `+80 gift birthday` is money coming in.',
            '- Add a date at the end when it wasn’t today: `@yesterday`, `@sat`, `@-3` (three days ago), `@4.7`.',
            'Shortcodes are set on **⚙ → Categories** with **#**. The rows go to your Cash account.',
          ],
          it: [
            'Se la tua Soldi ha il bot Telegram configurato (servono alcuni passi tecnici, vedi il README), puoi segnare una spesa in contanti con un messaggio nel momento in cui paghi.',
            'Un messaggio è: **importo**, lo **shortcode** di una categoria, poi una descrizione libera.',
            '- `12,50 dine pizza con Anna` è una spesa di 12,50 nella categoria con shortcode “dine”.',
            '- `+80 gift compleanno` è un’entrata.',
            '- Aggiungi una data alla fine se non era oggi: `@yesterday`, `@sat`, `@-3` (tre giorni fa), `@4.7`.',
            'Gli shortcode si impostano in **⚙ → Categories** con **#**. Le righe finiscono nel conto Cash.',
          ],
        },
      },
    ],
  },

  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'special',
    title: { en: 'Special cases', it: 'Casi particolari' },
    topics: [
      {
        id: 'split',
        page: 'inbox',
        shot: { click: ['button[aria-label="Split"]'], focus: '.splitbox' },
        keywords: 'split divide receipt several categories parts undo dividere scontrino',
        title: { en: 'Split one payment across categories', it: 'Dividi un pagamento su più categorie' },
        body: {
          en: [
            'One supermarket receipt can be part groceries and part household; a dinner you paid can be part yours and part an advance for friends ([[advance]]).',
            '1. Press **✂** on the row (Inbox or Transactions).',
            '2. Each line is a part: an amount and a category. **+ Add part** for more.',
            '3. The parts must add up exactly to the whole; the box tells you what is left. Then **Save split**.',
            'The parts show as separate rows with a **split** label and count in their own categories everywhere. **↺** merges them back into one row.',
          ],
          it: [
            'Uno scontrino del supermercato può essere in parte spesa alimentare e in parte casa; una cena che hai pagato tu può essere in parte tua e in parte un anticipo per gli amici ([[advance]]).',
            '1. Premi **✂** sulla riga (in Inbox o in Transactions).',
            '2. Ogni riga è una parte: un importo e una categoria. **+ Add part** per aggiungerne.',
            '3. Le parti devono sommare esattamente il totale; il riquadro ti dice quanto manca. Poi **Save split**.',
            'Le parti compaiono come righe separate con l’etichetta **split** e contano ognuna nella sua categoria, ovunque. **↺** le riunisce in una riga sola.',
          ],
        },
      },
      {
        id: 'refund',
        page: 'inbox',
        shot: { focus: 'button[aria-label="Offset an expense"]' },
        keywords: 'refund return money back offset repaid rimborso reso restituzione',
        title: { en: 'Refunds and money paid back', it: 'Rimborsi e soldi restituiti' },
        body: {
          en: [
            'A refund isn’t income: it undoes an earlier expense. Soldi calls this an **offset**.',
            '1. On the money coming in (Inbox or Transactions), press **↩**.',
            '2. Pick the expense it undoes. Search by payee, category or debt name. To cover several items at once, tick them all. The shortcut buttons above the list tick a whole debt at once, or the items that **add up exactly** to the repayment.',
            '3. Confirm. The row gets a **↩ offset** label.',
            'The refund is counted on the date and in the category of the original expense: a June refund for shoes bought in April lowers April’s shopping. That way each month shows what things really cost you.',
            'If more comes back than was owed, the extra becomes income. To undo the link, use the unlink button on the same row.',
          ],
          it: [
            'Un rimborso non è un’entrata: annulla una spesa precedente. Soldi lo chiama **offset**.',
            '1. Sui soldi in entrata (in Inbox o in Transactions), premi **↩**.',
            '2. Scegli la spesa che annulla. Cerca per beneficiario, categoria o nome del debito. Per coprire più voci insieme, spuntale tutte. I pulsanti rapidi sopra l’elenco spuntano un intero debito, o le voci che sommano esattamente la restituzione (**add up exactly**).',
            '3. Conferma. La riga riceve l’etichetta **↩ offset**.',
            'Il rimborso conta nella data e nella categoria della spesa originale: il rimborso di giugno per scarpe comprate ad aprile abbassa lo shopping di aprile. Così ogni mese mostra quanto ti sono costate davvero le cose.',
            'Se torna più di quanto era dovuto, l’eccedenza diventa un’entrata. Per annullare il collegamento, usa il pulsante per scollegare sulla stessa riga.',
          ],
        },
      },
      {
        id: 'advance',
        page: 'advances',
        shot: { focus: '.debt' },
        keywords: 'advance owed lent friends debt paid back write off anticipo prestito debito amici',
        title: { en: 'Money you paid for others (Owed to me)', it: 'Soldi anticipati per altri (Owed to me)' },
        body: {
          en: [
            'When you pay for someone who will pay you back (a dinner for friends, a train ticket), it isn’t your spending. Give it the **advances** category (or a split with an advances part, see [[split]]).',
            'Advances stay out of every spending total and show up in **Net worth → Owed to me**, grouped as **debts**: items with the same person or occasion name become one debt (“Birthday dinner”, “Marco”).',
            '- **Got paid back**: Soldi looks through your accounts for a matching payment; **This is it** links it. For cash, add it by hand: it pays the oldest items first.',
            '- **more → Person or occasion** renames the debt or groups items together.',
            '- **Never coming back?** **Write off** books what’s unpaid as your own spending, in the category you choose.',
            'While it is unpaid, what you are owed counts as something you own in [[networth]].',
          ],
          it: [
            'Quando paghi per qualcuno che ti restituirà i soldi (una cena con amici, un biglietto del treno), non è una tua spesa. Dagli la categoria **advances** (o uno split con una parte advances, vedi [[split]]).',
            'Gli anticipi restano fuori da tutti i totali di spesa e compaiono in **Net worth → Owed to me**, raggruppati in **debiti**: le voci con lo stesso nome di persona o occasione diventano un unico debito (“Cena di compleanno”, “Marco”).',
            '- **Got paid back**: Soldi cerca nei tuoi conti un pagamento che corrisponde; **This is it** lo collega. Per i contanti aggiungilo a mano: copre prima le voci più vecchie.',
            '- **more → Person or occasion** rinomina il debito o raggruppa le voci.',
            '- **Never coming back?** **Write off** registra ciò che non è stato restituito come tua spesa, nella categoria che scegli.',
            'Finché non è restituito, ciò che ti devono conta come qualcosa che possiedi nel [[networth]].',
          ],
        },
      },
      {
        id: 'exclude',
        page: 'transactions',
        shot: { open: ['button[aria-label="Toggle excluded"]', 'table.tx tbody tr:not(.grouphead):not(.expand)'], focus: 'button[aria-label="Toggle excluded"]' },
        keywords: 'exclude excluded hide one-off totals deposit ignore escludere escluso',
        title: { en: 'Leave a row out of the totals', it: 'Escludi una riga dai totali' },
        body: {
          en: [
            'Some money should stay in the account but not count as spending or income: a rental deposit, money you moved for someone else, a correction.',
            'Press **⊘** on the row (on a phone or an upright iPad, tap the row first). It gets an **excluded** label and drops out of every spending, income and budget number. It still counts in the account’s balance, because the money really moved. **◉** puts it back.',
            'Every excluded row of an account is listed under **Accounts → Edit → Adjustments**, with **Un-exclude**.',
            'Not to be confused with a transfer ([[transfer]]) or a refund ([[refund]]), which Soldi already keeps out of the totals by itself.',
          ],
          it: [
            'Certi soldi devono restare nel conto ma non contare come spesa o entrata: una caparra d’affitto, soldi spostati per conto di altri, una correzione.',
            'Premi **⊘** sulla riga (sul telefono o su un iPad in verticale, tocca prima la riga). Riceve l’etichetta **excluded** ed esce da ogni numero di spese, entrate e budget. Conta ancora nel saldo del conto, perché i soldi si sono mossi davvero. **◉** la rimette nei conti.',
            'Tutte le righe escluse di un conto sono elencate in **Accounts → Edit → Adjustments**, con **Un-exclude**.',
            'Da non confondere con un trasferimento ([[transfer]]) o un rimborso ([[refund]]), che Soldi tiene già fuori dai totali da solo.',
          ],
        },
      },
      {
        id: 'reconcile',
        page: 'accounts',
        shot: { click: ['.c-name button.name'], focus: 'tr.expand' },
        keywords: 'reconcile balance wrong correct fix adjust match bank riconcilia saldo sbagliato',
        title: { en: 'Make a balance match your bank', it: 'Allinea un saldo alla banca' },
        body: {
          en: [
            'If an account’s balance in Soldi differs from what your bank says (a missing opening balance, a forgotten cash expense), don’t hunt for it: reconcile.',
            '1. In **Net worth → Accounts**, press **Reconcile** on the account (on a phone, tap the account’s name).',
            '2. In **Real balance** type what your bank shows today, and a note if you like.',
            '3. Press **Adjust by …**: Soldi adds one adjustment row for the difference.',
            'The adjustment is excluded from spending (see [[exclude]]), so your months don’t change: only the balance is corrected. Adjustments are listed under **Edit → Adjustments**, where you can delete one.',
          ],
          it: [
            'Se il saldo di un conto in Soldi è diverso da quello della banca (un saldo iniziale mancante, una spesa in contanti dimenticata), non serve cercare l’errore: riconcilia.',
            '1. In **Net worth → Accounts**, premi **Reconcile** sul conto (sul telefono, tocca il nome del conto).',
            '2. In **Real balance** scrivi il saldo che la banca mostra oggi, e una nota se vuoi.',
            '3. Premi **Adjust by …**: Soldi aggiunge una riga di rettifica per la differenza.',
            'La rettifica è esclusa dalle spese (vedi [[exclude]]), quindi i tuoi mesi non cambiano: si corregge solo il saldo. Le rettifiche sono elencate in **Edit → Adjustments**, dove puoi eliminarne una.',
          ],
        },
      },
      {
        id: 'archive',
        page: 'accounts',
        keywords: 'archive close account old hide write off chiudere archiviare conto',
        title: { en: 'Close an account', it: 'Chiudi un conto' },
        body: {
          en: [
            'When you close an account at the bank, archive it in Soldi: **Accounts → Edit → Archive**. Its history stays in every past month; it just stops showing in lists and pickers.',
            'An account with money still on it has to be emptied first, and Soldi offers how:',
            '- **Move & archive** (or **Pay & archive** for a debt): a transfer to another account takes the rest.',
            '- **Write off & archive**: one excluded row brings it to zero. Net worth drops by that amount today; spending is untouched.',
            '**show archived** at the bottom of the list brings archived accounts back into view, with **Unarchive**.',
          ],
          it: [
            'Quando chiudi un conto in banca, archivialo in Soldi: **Accounts → Edit → Archive**. Il suo storico resta in tutti i mesi passati; semplicemente non compare più negli elenchi e nei menu.',
            'Un conto con ancora dei soldi va prima svuotato, e Soldi propone come:',
            '- **Move & archive** (o **Pay & archive** per un debito): un trasferimento verso un altro conto prende il resto.',
            '- **Write off & archive**: una riga esclusa lo porta a zero. Il patrimonio scende di quella cifra oggi; le spese non cambiano.',
            '**show archived** in fondo all’elenco mostra di nuovo i conti archiviati, con **Unarchive**.',
          ],
        },
      },
      {
        id: 'interest',
        page: 'accounts',
        keywords: 'interest savings rate compound monthly yearly interessi risparmio tasso',
        title: { en: 'Interest on savings', it: 'Interessi sui risparmi' },
        body: {
          en: [
            'Interest is set on the account, not typed each month: **Accounts → Edit → Interest**. Give the yearly rate (% a year), how often it is paid and on which day.',
            'Soldi then books the interest by itself on the right day, in the **interest** category, and uses the rate to project the account in [[networth]].',
            'If your bank file already contains the interest payments, leave the rate empty so nothing is counted twice; a rule can sort those rows into **interest** instead.',
          ],
          it: [
            'Gli interessi si impostano sul conto, non si scrivono ogni mese: **Accounts → Edit → Interest**. Indica il tasso annuo (% a year), ogni quanto vengono pagati e in che giorno.',
            'Soldi poi registra gli interessi da solo nel giorno giusto, nella categoria **interest**, e usa il tasso per la proiezione del conto in [[networth]].',
            'Se il file della banca contiene già gli interessi, lascia vuoto il tasso così niente viene contato due volte; una regola può mettere quelle righe in **interest**.',
          ],
        },
      },
    ],
  },

  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'plan',
    title: { en: 'Budget and recurring', it: 'Budget e ricorrenti' },
    topics: [
      {
        id: 'recurring',
        page: 'recurring',
        tour: 'recurring',
        shot: { focus: 'table.items' },
        keywords: 'recurring rent salary subscription monthly fixed repeat auto-post expected track ricorrenti affitto stipendio abbonamento',
        title: { en: 'Rent, salary, subscriptions', it: 'Affitto, stipendio, abbonamenti' },
        body: {
          en: [
            'Things that repeat are **recurring items**. Add each one once, in **Budget → Recurring**, and Soldi knows it is coming: it feeds your budget, the “Still to come” list on the Dashboard and the forecast.',
            '- **Looks recurring**: after a few imports Soldi spots payments that repeat. **Track** turns one into a recurring item; the dismiss button hides a suggestion.',
            '- **＋ add** by hand: name, kind, account, category, amount, schedule (**monthly** on a day, **weekly** on a weekday, or **yearly** on a date) and the start date. Kind **transfer** is for a standing order to savings; **interest** takes its amount from the account’s rate.',
            '**auto-post** decides who writes the row. Off (shown as **expected**): the payment arrives with your bank import, and the item only announces it. On: Soldi itself adds the row on the due day, useful for things no bank file shows, like a cash allowance.',
            'In the list, **in budget** / **off-budget** chooses whether the item fills its category’s budget line. **✎** edits, **⊘** pauses, **↺** resumes, **✕** deletes. **Run now** books anything due right away (it also runs by itself every morning).',
          ],
          it: [
            'Le cose che si ripetono sono **voci ricorrenti**. Aggiungile una volta, in **Budget → Recurring**, e Soldi sa che arriveranno: alimentano il budget, la lista “Still to come” nella Dashboard e la previsione.',
            '- **Looks recurring**: dopo qualche importazione Soldi riconosce i pagamenti che si ripetono. **Track** ne trasforma uno in voce ricorrente; il pulsante per scartare nasconde un suggerimento.',
            '- **＋ add** a mano: nome, tipo, conto, categoria, importo, cadenza (**monthly** in un giorno del mese, **weekly** in un giorno della settimana, o **yearly** in una data) e data di inizio. Il tipo **transfer** serve per un bonifico periodico verso i risparmi; **interest** prende l’importo dal tasso del conto.',
            '**auto-post** decide chi scrive la riga. Spento (indicato come **expected**): il pagamento arriva con l’importazione della banca, e la voce lo annuncia soltanto. Acceso: è Soldi ad aggiungere la riga nel giorno previsto, utile per cose che nessun file della banca mostra, come una paghetta in contanti.',
            'Nell’elenco, **in budget** / **off-budget** sceglie se la voce riempie la riga di budget della sua categoria. **✎** modifica, **⊘** sospende, **↺** riprende, **✕** elimina. **Run now** registra subito ciò che è scaduto (lo fa anche da solo ogni mattina).',
          ],
        },
      },
      {
        id: 'budget',
        page: 'budgets',
        tour: 'budget',
        shot: { focus: t('budget-add') },
        keywords: 'budget target limit monthly yearly plan spending obiettivo limite mensile',
        title: { en: 'Set a budget', it: 'Imposta un budget' },
        body: {
          en: [
            'A budget is a target per category: how much you want to spend on it, per month or per year.',
            '1. In **Budget → This month**, open **— add a target for… —** and pick a category.',
            '2. Choose **every month** or **this month only**. For every month, also choose whether the figure is **per month** or **per year**: a yearly figure, like 600 for holidays, is spread over the months.',
            '3. Type the amount and press **Set target**.',
            'To change or remove a target, tap its line: **Save** or **remove**. Quicker still: **Set target…** next to a category under **Regular, no target** proposes your usual amount.',
            'Recurring items fill their category’s line by themselves (see [[recurring]]): you don’t need a target for rent.',
          ],
          it: [
            'Un budget è un obiettivo per categoria: quanto vuoi spendere, al mese o all’anno.',
            '1. In **Budget → This month**, apri **— add a target for… —** e scegli una categoria.',
            '2. Scegli **every month** (ogni mese) o **this month only** (solo questo mese). Per ogni mese scegli anche se la cifra è **per month** (al mese) o **per year** (all’anno): una cifra annua, come 600 per le vacanze, viene distribuita sui mesi.',
            '3. Scrivi l’importo e premi **Set target**.',
            'Per cambiare o togliere un obiettivo, tocca la sua riga: **Save** o **remove**. Ancora più veloce: **Set target…** accanto a una categoria in **Regular, no target** propone la tua cifra abituale.',
            'Le voci ricorrenti riempiono da sole la riga della loro categoria (vedi [[recurring]]): non serve un obiettivo per l’affitto.',
          ],
        },
      },
      {
        id: 'budget-read',
        page: 'budgets',
        shot: {},
        keywords: 'budget read tracked committed outside over under on track leggere budget sforato',
        title: { en: 'Reading the Budget page', it: 'Leggere la pagina Budget' },
        body: {
          en: [
            'The page compares what you planned with what really happened, one month at a time (← → to move, **Today** to come back).',
            '- **Tracked spending**: each category with a target, its spending so far against it. Tap a line for details. The count on top says how many are on track.',
            '- **Committed — recurring**: what your recurring items take, with ✓ once posted and **due** until then. **exclude** stops one feeding the budget.',
            '- **Regular, no target**: categories you spend on every month but haven’t budgeted, with what is usual for them.',
            '- **Outside the budget**: everything else spent this month, so nothing hides.',
            'Your income isn’t forecast here: it is often irregular, so the page sticks to what you plan to spend and what you did spend.',
          ],
          it: [
            'La pagina confronta ciò che avevi previsto con ciò che è successo davvero, un mese alla volta (← → per spostarti, **Today** per tornare).',
            '- **Tracked spending**: ogni categoria con un obiettivo e quanto hai speso finora rispetto a esso. Tocca una riga per i dettagli. Il conteggio in alto dice quante sono in linea.',
            '- **Committed — recurring**: quanto prendono le voci ricorrenti, con ✓ quando sono registrate e **due** fino ad allora. **exclude** ne toglie una dal budget.',
            '- **Regular, no target**: categorie in cui spendi ogni mese ma senza obiettivo, con la cifra abituale.',
            '- **Outside the budget**: tutto il resto speso nel mese, così niente resta nascosto.',
            'Le entrate qui non vengono previste: spesso sono irregolari, quindi la pagina si limita a quanto pensi di spendere e quanto hai speso.',
          ],
        },
      },
    ],
  },

  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'see',
    title: { en: 'Where you stand', it: 'A che punto sei' },
    topics: [
      {
        id: 'dashboard',
        page: '',
        shot: { focus: '.tiles' },
        keywords: 'dashboard tiles earned spent net left in budget still to come pace month home riepilogo',
        title: { en: 'The Dashboard', it: 'La Dashboard' },
        body: {
          en: [
            'One month at a glance (← → for other months, **Today** to come back).',
            '- The four tiles: **Left in budget** (or how far over), **Earned**, **Spent** and **Net** (earned minus spent). Under each, the **usual** for comparison ([[usual]]). Tap a tile to see how it is worked out.',
            '- The latest transaction’s date tells you how fresh your data is: if it is old, time for an [[import]].',
            '- **Budget**: how your targets are doing.',
            '- **Still to come**: recurring items due later this month; **expected** ones arrive with the bank import.',
            '- **Where it comes from** / **Where it’s going**: income and spending by category. Tap one to open its transactions.',
            '- **Spending pace**: this month’s spending day by day, against what is usual by the same day.',
          ],
          it: [
            'Un mese in un colpo d’occhio (← → per altri mesi, **Today** per tornare).',
            '- Le quattro caselle: **Left in budget** (quanto resta, o di quanto hai sforato), **Earned** (entrate), **Spent** (spese) e **Net** (entrate meno spese). Sotto ognuna il valore **usual**, cioè abituale, per confronto ([[usual]]). Tocca una casella per vedere come è calcolata.',
            '- La data dell’ultima transazione dice quanto sono aggiornati i dati: se è vecchia, è ora di un’[[import]].',
            '- **Budget**: come vanno i tuoi obiettivi.',
            '- **Still to come**: le voci ricorrenti previste più avanti nel mese; quelle **expected** arrivano con l’importazione della banca.',
            '- **Where it comes from** / **Where it’s going**: entrate e spese per categoria. Toccane una per aprire le sue transazioni.',
            '- **Spending pace**: la spesa del mese giorno per giorno, rispetto a quella abituale allo stesso giorno.',
          ],
        },
      },
      {
        id: 'networth',
        page: 'networth',
        shot: {},
        keywords: 'net worth wealth total assets liabilities projection forecast chart patrimonio previsione',
        title: { en: 'Net worth', it: 'Patrimonio (Net worth)' },
        body: {
          en: [
            '**Net worth → Overview** adds up everything you own (every account, plus what you are owed: [[advance]]) minus what you owe (credit cards, loans).',
            'The chart shows how it moved month by month, and continues as a projection for the months ahead: your recurring items, your usual spending and any interest. The buttons (**3m**, **6m**…) choose how far ahead to look; the band widens because the further away, the less certain.',
            '**table** shows the same numbers month by month; **chart** goes back.',
            'The projection never uses your budget targets, only what you actually tend to do.',
          ],
          it: [
            '**Net worth → Overview** somma tutto ciò che possiedi (ogni conto, più ciò che ti devono: [[advance]]) meno ciò che devi (carte di credito, prestiti).',
            'Il grafico mostra come è cambiato mese per mese, e prosegue con una previsione per i mesi a venire: voci ricorrenti, spesa abituale ed eventuali interessi. I pulsanti (**3m**, **6m**…) scelgono quanto guardare avanti; la fascia si allarga perché più è lontano, meno è certo.',
            '**table** mostra gli stessi numeri mese per mese; **chart** torna al grafico.',
            'La previsione non usa mai i tuoi obiettivi di budget, solo quello che fai davvero di solito.',
          ],
        },
      },
      {
        id: 'analysis',
        page: 'analysis',
        shot: {},
        keywords: 'analysis report year month compare categories payees changes trends analisi confronto',
        title: { en: 'Analysis', it: 'Analisi' },
        body: {
          en: [
            'For questions over time: where did the money go this year? What changed since last month?',
            '- **Year**, **Month** or **Custom** dates at the top; the comparison period shows next to it.',
            '- **Month by month**: income against spending for each month. Hover or tap a month for its numbers.',
            '- The category table: every month of the period, its average (**Avg**) and **Total**. Tap a month heading to open that month; tap a category to see inside it.',
            '- **Biggest changes**: the categories that moved most against the previous period.',
            '- **Payees**: where you spend, sorted by **Times**, **Biggest** or **Total**.',
          ],
          it: [
            'Per le domande nel tempo: dove sono finiti i soldi quest’anno? Cosa è cambiato rispetto al mese scorso?',
            '- In alto **Year**, **Month** o date a scelta (**Custom**); accanto compare il periodo di confronto.',
            '- **Month by month**: entrate e spese per ogni mese. Passa sopra o tocca un mese per vedere i numeri.',
            '- La tabella delle categorie: ogni mese del periodo, la media (**Avg**) e il **Total**. Tocca l’intestazione di un mese per aprirlo; tocca una categoria per vederci dentro.',
            '- **Biggest changes**: le categorie che sono cambiate di più rispetto al periodo precedente.',
            '- **Payees**: dove spendi, ordinati per **Times** (volte), **Biggest** (la più grande) o **Total**.',
          ],
        },
      },
      {
        id: 'usual',
        page: '',
        keywords: 'usual average median mean normal compare abituale media mediana',
        title: { en: '“Usual” and “average”', it: '“Usual” e “average”' },
        body: {
          en: [
            'Soldi uses two different words on purpose.',
            '- **usual** is the typical month: the middle value of your recent months (the median). One exceptional month, like a holiday, barely moves it. Every “vs usual” comparison uses it.',
            '- **avg** is the plain average: the total divided by the number of months. One big month pulls it up. It is used where totals have to add up, such as planning.',
            'Both only look at months since your data begins, so a new install isn’t dragged down by empty months.',
          ],
          it: [
            'Soldi usa due parole diverse di proposito.',
            '- **usual** è il mese tipico: il valore di mezzo dei tuoi mesi recenti (la mediana). Un mese eccezionale, come una vacanza, lo sposta appena. Ogni confronto “vs usual” usa questo.',
            '- **avg** è la media semplice: il totale diviso per il numero di mesi. Un mese grosso la alza. Si usa dove i totali devono tornare, come nella pianificazione.',
            'Entrambi guardano solo i mesi da quando iniziano i tuoi dati, così un’installazione nuova non viene abbassata da mesi vuoti.',
          ],
        },
      },
    ],
  },

  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'setup',
    title: { en: 'Settings and upkeep', it: 'Impostazioni e manutenzione' },
    topics: [
      {
        id: 'device',
        page: 'device',
        shot: {},
        keywords: 'time zone sign out log out device lost phone fuso orario esci disconnetti',
        title: { en: 'Time zone and signing out', it: 'Fuso orario e uscita' },
        body: {
          en: [
            '**⚙ → This device**:',
            '- **Time zone** decides when “today” starts: when recurring items are booked and which month is the current one. It was taken from your browser on your first visit; **Use this device’s** sets it again from the device you are holding.',
            '- **Sign out** signs this device out. To sign out every device at once (a lost phone), change your setup code: see [[password]].',
          ],
          it: [
            '**⚙ → This device**:',
            '- **Time zone** (fuso orario) decide quando inizia “oggi”: quando vengono registrate le voci ricorrenti e qual è il mese corrente. È stato preso dal browser alla prima visita; **Use this device’s** lo reimposta dal dispositivo che hai in mano.',
            '- **Sign out** scollega questo dispositivo. Per scollegarli tutti insieme (un telefono perso), cambia il codice di accesso: vedi [[password]].',
          ],
        },
      },
      {
        id: 'password',
        page: 'device',
        keywords: 'password setup code change lost phone security codice accesso cambiare',
        title: { en: 'Change your setup code', it: 'Cambia il codice di accesso' },
        body: {
          en: [
            'Your setup code is your password for Soldi. It is kept by Cloudflare, not in the app:',
            '1. In the Cloudflare dashboard open **Workers & Pages** → **soldi**.',
            '2. **Settings** → **Variables and Secrets** → edit **SETUP_CODE**.',
            '3. Save. Use at least 20 characters: four random words joined by dashes are easy to type and hard to guess.',
            'Every device is signed out and asks for the new code once.',
          ],
          it: [
            'Il codice di accesso è la tua password di Soldi. Lo custodisce Cloudflare, non l’app:',
            '1. Nella dashboard di Cloudflare apri **Workers & Pages** → **soldi**.',
            '2. **Settings** → **Variables and Secrets** → modifica **SETUP_CODE**.',
            '3. Salva. Usa almeno 20 caratteri: quattro parole a caso unite da trattini sono facili da scrivere e difficili da indovinare.',
            'Tutti i dispositivi vengono scollegati e chiedono il nuovo codice una volta.',
          ],
        },
      },
      {
        id: 'update',
        page: 'device',
        keywords: 'update new version github actions upgrade aggiornare nuova versione',
        title: { en: 'Getting updates', it: 'Aggiornamenti' },
        body: {
          en: [
            'When a new version of Soldi is out:',
            '1. Open **your copy of Soldi on GitHub** and go to the **Actions** tab.',
            '2. Pick **Update Soldi** → **Run workflow**.',
            '3. A few minutes later your app has the new version, and this guide with it.',
            'Your data isn’t touched: it lives in your Cloudflare database, not in the code.',
          ],
          it: [
            'Quando esce una nuova versione di Soldi:',
            '1. Apri **la tua copia di Soldi su GitHub** e vai nella scheda **Actions**.',
            '2. Scegli **Update Soldi** → **Run workflow**.',
            '3. Pochi minuti dopo la tua app ha la nuova versione, e questa guida con lei.',
            'I tuoi dati non vengono toccati: stanno nel tuo database Cloudflare, non nel codice.',
          ],
        },
      },
      {
        id: 'backup',
        page: 'device',
        keywords: 'backup export restore safety data copy time travel copia di sicurezza esportare',
        title: { en: 'Backups', it: 'Copie di sicurezza' },
        body: {
          en: [
            'Your data lives in a Cloudflare D1 database. Cloudflare keeps a rolling history of it (**Time Travel**), so the database can be put back to any moment of the last days, even after a mistake.',
            'For a copy of your own, on a computer with Node.js: `npx wrangler d1 export soldi --remote --output soldi-backup.sql`. Keep the file somewhere private: it holds your whole financial history.',
            'Your bank CSV files are a backup too: importing them again never duplicates anything.',
          ],
          it: [
            'I tuoi dati stanno in un database Cloudflare D1. Cloudflare ne conserva una cronologia (**Time Travel**), così il database può essere riportato a qualsiasi momento degli ultimi giorni, anche dopo un errore.',
            'Per una copia tutta tua, da un computer con Node.js: `npx wrangler d1 export soldi --remote --output soldi-backup.sql`. Tieni il file in un posto privato: contiene tutta la tua storia finanziaria.',
            'Anche i file CSV della banca sono una copia: reimportarli non duplica mai niente.',
          ],
        },
      },
    ],
  },
];

export const allTopics: Topic[] = guide.flatMap((s) => s.topics);

export function topicById(id: string): Topic | undefined {
  return allTopics.find((x) => x.id === id);
}

// ── Where to find a screen, in the words of the layout you're using ──────────
// Built from lib/navmodel.ts, so a renamed tab can't leave the guide behind.

function tabName(label: string, title: string | undefined): string {
  if (label === '⚙') return '⚙';
  if (label === '+') return '+';
  return title ?? label;
}

export function whereIs(path: string, layout: Layout, lang: Lang): string {
  const section = sectionFor(path);
  const subs = subTabsFor(section);
  const main = `**${tabName(section.label, undefined)}**`;
  const sub = subs.length ? `**${routeFor(path).label}**` : '';
  if (layout === 'phone') {
    if (lang === 'it') return sub ? `Striscia a sinistra: ${main}, poi striscia a destra: ${sub}` : `Striscia a sinistra: ${main}`;
    return sub ? `Left strip: ${main}, then right strip: ${sub}` : `Left strip: ${main}`;
  }
  if (lang === 'it') return sub ? `Schede in alto: ${main} → ${sub}` : `Schede in alto: ${main}`;
  return sub ? `Top tabs: ${main} → ${sub}` : `Top tabs: ${main}`;
}

// ── Body text → blocks ───────────────────────────────────────────────────────
export type Block = { kind: 'p' | 'ol' | 'ul'; items: string[] };

export function blocks(paras: string[]): Block[] {
  const out: Block[] = [];
  for (const p of paras) {
    const ol = /^\d+\.\s/.exec(p);
    const kind: Block['kind'] = ol ? 'ol' : p.startsWith('- ') ? 'ul' : 'p';
    const text = kind === 'p' ? p : p.replace(/^(\d+\.|-)\s/, '');
    const last = out[out.length - 1];
    if (kind !== 'p' && last?.kind === kind) last.items.push(text);
    else out.push({ kind, items: [text] });
  }
  return out;
}

export type Span = { kind: 'text' | 'bold' | 'code' | 'link'; text: string; id?: string };

/** `**bold**`, `` `code` `` and `[[topic]]` → spans. Never HTML, so no escaping to get wrong. */
export function spans(s: string, lang: Lang): Span[] {
  const out: Span[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[\[([a-z-]+)\]\]/g;
  let at = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > at) out.push({ kind: 'text', text: s.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ kind: 'bold', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'code', text: m[2] });
    else {
      const topic = topicById(m[3]!);
      out.push({ kind: 'link', id: m[3], text: topic ? topic.title[lang] : m[3]! });
    }
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push({ kind: 'text', text: s.slice(at) });
  return out;
}

/** Plain text of a topic, for the search box. */
export function searchText(topic: Topic, lang: Lang): string {
  return `${topic.title[lang]} ${topic.keywords} ${topic.body[lang].join(' ')}`.replace(/\*\*|`|\[\[|\]\]/g, '').toLowerCase();
}

/** The screen each picture is taken at (scripts/guide-shots.ts). The page uses
 *  the same numbers to reserve each picture's space before it loads, so a link
 *  to a topic lands on it instead of being pushed down by pictures above. */
export const SHOT_SIZE: Record<Layout, { width: number; height: number; dpr: number }> = {
  phone: { width: 390, height: 844, dpr: 2 },
  tablet: { width: 820, height: 1180, dpr: 1 },
  desktop: { width: 1280, height: 800, dpr: 1 },
};

export function shotUrl(id: string, layout: Layout): string {
  return `/guide/${id}-${layout}.jpg`;
}
