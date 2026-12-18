/**
 * The fixed course. The APP decides what each lesson teaches; the tutor may not add to it.
 * Every seventh lesson is a review lesson with no new words.
 *
 * Word format: "German = English". Nouns: "der Zug, Züge = train" (article, then the plural).
 * Only nouns carry a lower-case article, so "Das stimmt" is read as a phrase.
 */
import { normalizeGerman, type Item } from './srs';

export interface Word {
  german: string;
  english: string;
  article?: string;
  plural?: string;
}

export interface Unit {
  /** Lesson number as shown to the learner. */
  n: number;
  topic: number;
  /** Used for the tutor and the Progress page; never shown in the lesson picker. */
  title: string;
  words: Word[];
  grammar?: string;
  /** Role-play scene. */
  scene: string;
  review: boolean;
}

type Raw = [topic: number, title: string, scene: string, words: string[], grammar?: string];

const RAW: Raw[] = [
  // 1-7
  [1, 'Saying hello and goodbye', 'You pass each other in a hotel at different times of day: greet him, then say goodbye.', ['Hallo = hello', 'Guten Morgen = good morning', 'Guten Tag = good day', 'Guten Abend = good evening', 'Tschüss = bye (informal)', 'Auf Wiedersehen = goodbye (formal)']],
  [1, 'Please, thank you, yes and no', 'You hold a door, then offer him things in English; he accepts or refuses politely in German.', ['bitte = please; you\'re welcome', 'danke = thank you', 'Danke schön = thank you very much', 'ja = yes', 'nein = no', 'Entschuldigung = excuse me; sorry']],
  [1, 'When you don\'t understand', 'A passer-by greets him and he has trouble following.', ['Ich verstehe nicht = I don\'t understand', 'Wie bitte? = pardon?', 'Noch einmal, bitte = once more, please', 'Langsamer, bitte = slower, please', 'Sprechen Sie Englisch? = do you speak English?', 'Ich spreche ein bisschen Deutsch = I speak a little German']],
  [2, 'Names', 'You meet at a party (du), then at an office (Sie). Exchange names.', ['Wie heißen Sie? = what is your name? (formal)', 'Wie heißt du? = what is your name? (informal)', 'Ich heiße = my name is', 'Und Sie? = and you? (formal)', 'Und du? = and you? (informal)', 'Freut mich = nice to meet you'], 'Sie is formal, du is for friends; the verb ending changes with it'],
  [2, 'How are you?', 'You meet a friend (du), then a neighbour (Sie), and ask how he is.', ['Wie geht es Ihnen? = how are you? (formal)', 'Wie geht\'s? = how are you? (informal)', 'gut = good', 'Sehr gut, danke = very well, thank you', 'Nicht so gut = not so good', 'Es geht = so-so']],
  [2, 'Where are you from?', 'A new acquaintance asks his name, where he is from and where he lives.', ['Woher kommen Sie? = where are you from? (formal)', 'Woher kommst du? = where are you from? (informal)', 'Ich komme aus = I come from', 'Wo wohnen Sie? = where do you live? (formal)', 'Wo wohnst du? = where do you live? (informal)', 'Ich wohne in = I live in'], 'verb endings: ich -e, du -st, Sie -en'],
  [2, 'Review of lessons 1 to 6', 'A first meeting from hello to goodbye: greeting, names, how he is, where he is from.', []],
  // 8-14
  [2, 'Work and study', 'Someone at a party asks what he does.', ['Was machen Sie? = what do you do? (formal)', 'Was machst du? = what do you do? (informal)', 'Ich bin Student = I am a student (male)', 'Ich studiere Wirtschaft = I study economics', 'Ich arbeite = I work', 'Ich lerne Deutsch = I am learning German', 'die Universität, Universitäten = university'], 'the verb is the second element in a sentence'],
  [3, 'Numbers 0 to 10', 'Give and take phone numbers and room numbers, digit by digit.', ['null = zero', 'eins = one', 'zwei = two', 'drei = three', 'vier = four', 'fünf = five', 'sechs = six', 'sieben = seven', 'acht = eight', 'neun = nine', 'zehn = ten']],
  [3, 'Numbers 11 to 100', 'Say numbers to each other: he repeats yours, then you repeat his.', ['elf = eleven', 'zwölf = twelve', 'dreizehn = thirteen', 'sechzehn = sixteen', 'siebzehn = seventeen', 'zwanzig = twenty', 'einundzwanzig = twenty-one', 'dreißig = thirty', 'hundert = hundred'], 'in 21 to 99 the units come first: ein-und-zwanzig is one-and-twenty'],
  [3, 'Prices', 'You sell things at a market, pointing at them in English. He asks prices and reacts.', ['Was kostet das? = how much is that?', 'Das kostet = that costs', 'der Euro, Euro = euro', 'teuer = expensive', 'billig = cheap', 'Das ist zu teuer = that is too expensive']],
  [3, 'Telling the time', 'He asks a passer-by for the time, then asks what time something is.', ['Wie spät ist es? = what time is it?', 'Es ist drei Uhr = it is three o\'clock', 'halb vier = half past three', 'Um wie viel Uhr? = at what time?', 'jetzt = now', 'heute = today', 'morgen = tomorrow'], 'halb vier means halfway to four, so half past three'],
  [3, 'Days of the week', 'Fix a day and a time for an appointment.', ['Wann? = when?', 'der Montag, Montage = Monday', 'der Dienstag, Dienstage = Tuesday', 'der Mittwoch, Mittwoche = Wednesday', 'der Donnerstag, Donnerstage = Thursday', 'der Freitag, Freitage = Friday', 'der Samstag, Samstage = Saturday', 'der Sonntag, Sonntage = Sunday', 'am Montag = on Monday']],
  [3, 'Review of lessons 8 to 13', 'At a market and afterwards: ask prices, ask the time, agree on a day, say what he does.', []],
  // 15-21
  [4, 'Ordering a drink', 'You are a waiter in a café; he orders drinks with and without things.', ['Ich möchte = I would like', 'der Kaffee, Kaffees = coffee', 'der Tee, Tees = tea', 'das Wasser = water', 'die Milch = milk', 'mit = with', 'ohne = without', 'Einen Kaffee, bitte = a coffee, please'], 'accusative: only masculine changes, ein Kaffee becomes einen Kaffee'],
  [4, 'In the restaurant', 'You are a waiter. He asks for a table and the menu, then orders.', ['Einen Tisch für zwei, bitte = a table for two, please', 'die Speisekarte, Speisekarten = menu', 'Was möchten Sie? = what would you like?', 'Ich nehme = I\'ll have; I\'ll take', 'die Suppe, Suppen = soup', 'der Salat, Salate = salad', 'das Brot, Brote = bread']],
  [4, 'What is in this dish?', 'You are a waiter; one dish contains something he does not eat.', ['Was ist da drin? = what is in it?', 'Ist da Fleisch drin? = is there meat in it?', 'das Fleisch = meat', 'der Fisch, Fische = fish', 'der Käse = cheese', 'das Ei, Eier = egg', 'Ich esse kein Fleisch = I don\'t eat meat', 'vegetarisch = vegetarian'], 'kein means no or not any'],
  [4, 'Paying in the restaurant', 'The meal is over; he asks for the bill and pays.', ['Die Rechnung, bitte = the bill, please', 'Zusammen oder getrennt? = together or separately?', 'zusammen = together', 'getrennt = separately', 'Mit Karte, bitte = by card, please', 'bar = in cash', 'Stimmt so = keep the change', 'Das schmeckt gut = that tastes good']],
  [5, 'Where is it?', 'He stops you in the street and asks for the station and a toilet.', ['Wo ist = where is', 'der Bahnhof, Bahnhöfe = station', 'die Toilette, Toiletten = toilet', 'links = left', 'rechts = right', 'geradeaus = straight ahead', 'hier = here', 'dort = there']],
  [5, 'Is it far?', 'He asks the way to the station and whether he can walk.', ['Ist es weit? = is it far?', 'weit = far', 'nicht weit = not far', 'Wie komme ich zum Bahnhof? = how do I get to the station?', 'zu Fuß = on foot', 'die Straße, Straßen = street', 'die Haltestelle, Haltestellen = stop (bus, tram)']],
  [5, 'Review of lessons 15 to 20', 'He asks the way to a restaurant, then orders, asks about a dish and pays.', []],
  // 22-28
  [5, 'Trains and buses', 'You work at the station information desk.', ['der Zug, Züge = train', 'der Bus, Busse = bus', 'die U-Bahn, U-Bahnen = underground', 'das Gleis, Gleise = platform', 'Wann fährt der Zug? = when does the train leave?', 'Von welchem Gleis? = from which platform?', 'nach Berlin = to Berlin'], 'nach is used for travelling to cities and most countries'],
  [5, 'Buying a ticket', 'You sell train tickets; he has to change trains once.', ['die Fahrkarte, Fahrkarten = ticket', 'Eine Fahrkarte nach Berlin, bitte = a ticket to Berlin, please', 'einfach = one way', 'hin und zurück = there and back', 'Muss ich umsteigen? = do I have to change?', 'Sie müssen umsteigen = you have to change', 'Ist hier noch frei? = is this seat free?'], 'modal verbs: muss comes second and the other verb goes to the end'],
  [6, 'Checking in to a hotel', 'You are a hotel receptionist; he checks in.', ['das Hotel, Hotels = hotel', 'das Zimmer, Zimmer = room', 'Ich habe eine Reservierung = I have a reservation', 'Für eine Nacht = for one night', 'der Schlüssel, Schlüssel = key', 'das Frühstück = breakfast', 'Wann gibt es Frühstück? = when is breakfast?']],
  [6, 'Problems in the hotel', 'You are the receptionist; something in his room is wrong.', ['Das Zimmer ist zu laut = the room is too loud', 'laut = loud', 'kalt = cold', 'warm = warm', 'die Dusche, Duschen = shower', 'Die Dusche ist kaputt = the shower is broken', 'das WLAN = wifi', 'Wie ist das Passwort? = what is the password?']],
  [6, 'Shopping for clothes', 'You are a shop assistant; the first size does not fit.', ['Ich suche = I am looking for', 'Ich schaue nur = I\'m just looking', 'Haben Sie das größer? = do you have it bigger?', 'Haben Sie das kleiner? = do you have it smaller?', 'das Hemd, Hemden = shirt', 'die Jacke, Jacken = jacket', 'Kann ich das anprobieren? = can I try it on?'], 'kann works like muss: the other verb goes to the end'],
  [6, 'Paying in a shop', 'You are at the till, shortly before closing time.', ['Ich nehme das = I\'ll take that', 'Kann ich mit Karte zahlen? = can I pay by card?', 'Nur bar = cash only', 'die Tüte, Tüten = bag', 'offen = open', 'geschlossen = closed', 'Wann machen Sie zu? = when do you close?'], 'separable verbs: zumachen splits, and zu goes to the end'],
  [6, 'Review of lessons 22 to 27', 'A travel day: buy a ticket, check in, report a problem, then buy something in a shop.', []],
  // 29-35
  [7, 'Family', 'A new acquaintance asks about his family, and he asks back.', ['die Familie, Familien = family', 'die Mutter, Mütter = mother', 'der Vater, Väter = father', 'der Bruder, Brüder = brother', 'die Schwester, Schwestern = sister', 'Hast du Geschwister? = do you have brothers or sisters?', 'Ich habe einen Bruder = I have a brother', 'Ich habe eine Schwester = I have a sister']],
  [7, 'Hobbies', 'Find out what you both like doing.', ['Was machst du gern? = what do you like doing?', 'Ich lese gern = I like reading', 'Ich spiele gern Schach = I like playing chess', 'Ich höre gern Musik = I like listening to music', 'Ich reise gern = I like travelling', 'das Buch, Bücher = book', 'der Sport = sport'], 'verb plus gern means to like doing something'],
  [7, 'Daily routine', 'Compare your normal day with his.', ['Ich stehe um sieben Uhr auf = I get up at seven', 'Ich gehe zur Arbeit = I go to work', 'Ich gehe nach Hause = I go home', 'früh = early', 'spät = late', 'am Abend = in the evening', 'immer = always', 'manchmal = sometimes'], 'aufstehen splits: auf goes to the end'],
  [7, 'Small talk', 'You chat with him on a train about his trip.', ['Sind Sie zum ersten Mal hier? = is this your first time here?', 'Gefällt es Ihnen hier? = do you like it here?', 'Es gefällt mir = I like it', 'schön = beautiful; nice', 'interessant = interesting', 'Wie lange bleiben Sie? = how long are you staying?', 'Ich bleibe eine Woche = I am staying for a week'], 'dative: es gefällt mir is literally it pleases to-me'],
  [8, 'Making plans', 'You invite him out; the first time does not suit him.', ['Hast du morgen Zeit? = do you have time tomorrow?', 'die Zeit, Zeiten = time', 'Wollen wir ins Kino gehen? = shall we go to the cinema?', 'das Kino, Kinos = cinema', 'gerne = gladly; I\'d love to', 'Leider kann ich nicht = unfortunately I can\'t', 'Wann treffen wir uns? = when shall we meet?', 'Bis morgen = see you tomorrow']],
  [8, 'The weather', 'Decide what to do today, depending on the weather.', ['Wie ist das Wetter? = what is the weather like?', 'das Wetter = weather', 'Es regnet = it is raining', 'Es schneit = it is snowing', 'Die Sonne scheint = the sun is shining', 'die Sonne, Sonnen = sun', 'der Regenschirm, Regenschirme = umbrella']],
  [8, 'Review of lessons 29 to 34', 'An evening with a new friend: family, hobbies, his day, the weather, and a plan for tomorrow.', []],
  // 36-42
  [8, 'Opinions', 'Give your opinion on cinemas, hotels and food; ask for his and disagree once.', ['Was denkst du? = what do you think?', 'Ich finde das gut = I think that is good', 'Ich finde das nicht gut = I don\'t think that is good', 'Das stimmt = that\'s right', 'Das stimmt nicht = that\'s not right', 'vielleicht = maybe', 'besser = better', 'Warum? = why?']],
  [9, 'What did you do yesterday?', 'Ask each other about yesterday.', ['Was hast du gestern gemacht? = what did you do yesterday?', 'gestern = yesterday', 'Ich habe gearbeitet = I worked', 'Ich habe Deutsch gelernt = I studied German', 'Ich habe ein Buch gelesen = I read a book', 'Ich habe Suppe gegessen = I ate soup', 'Ich habe ein Hemd gekauft = I bought a shirt'], 'Perfekt: habe comes second and the participle goes to the end'],
  [9, 'Where did you go?', 'He tells you about a trip; you ask questions.', ['Wo warst du? = where were you?', 'Ich war in Berlin = I was in Berlin', 'Es war schön = it was nice', 'Ich bin nach Berlin gefahren = I travelled to Berlin', 'Ich bin ins Kino gegangen = I went to the cinema', 'Ich bin zu Hause geblieben = I stayed at home', 'letzte Woche = last week'], 'verbs of movement, and bleiben, use bin instead of habe in the Perfekt'],
  [10, 'Lost things', 'You work at the lost property office.', ['Können Sie mir helfen? = can you help me?', 'Ich habe mein Handy verloren = I have lost my phone', 'das Handy, Handys = mobile phone', 'die Tasche, Taschen = bag', 'der Pass, Pässe = passport', 'das Fundbüro, Fundbüros = lost property office', 'Wo haben Sie es verloren? = where did you lose it?']],
  [10, 'Delays', 'You work at the station; his train is late.', ['Der Zug hat Verspätung = the train is delayed', 'die Verspätung, Verspätungen = delay', 'Der Zug fällt aus = the train is cancelled', 'Ich habe den Zug verpasst = I missed the train', 'Wann fährt der nächste Zug? = when does the next train leave?', 'Wie lange dauert das? = how long does that take?', 'Ich warte = I am waiting']],
  [10, 'Pharmacy and emergencies', 'You are a pharmacist; he describes what is wrong.', ['die Apotheke, Apotheken = pharmacy', 'der Arzt, Ärzte = doctor', 'Ich bin krank = I am ill', 'Ich habe Kopfschmerzen = I have a headache', 'Mir ist schlecht = I feel sick', 'das Medikament, Medikamente = medicine', 'Ich brauche einen Arzt = I need a doctor', 'Hilfe! = help!']],
  [10, 'Review of lessons 36 to 41', 'A difficult travel day: a delay, a lost bag and a headache. Afterwards he tells you what happened.', []],
];

function parseWord(s: string): Word {
  const at = s.indexOf(' = ');
  const left = s.slice(0, at);
  const english = s.slice(at + 3);
  const noun = /^(der|die|das) ([A-ZÄÖÜ][^\s,]*)(?:, ([A-ZÄÖÜ]\S*))?$/.exec(left);
  return noun ? { german: noun[2], english, article: noun[1], plural: noun[3] } : { german: left, english };
}

export const UNITS: Unit[] = RAW.map(([topic, title, scene, words, grammar], i) => ({
  n: i + 1,
  topic,
  title,
  scene,
  grammar,
  words: words.map(parseWord),
  review: words.length === 0,
}));

export function unitByNumber(n: number): Unit {
  return UNITS[Math.min(Math.max(1, n), UNITS.length) - 1];
}

/** Where to start for someone who used the app before it had fixed lessons. */
export function firstUnitOfTopic(topic: number): number {
  return UNITS.find((u) => u.topic === topic)?.n ?? 1;
}

const key = (w: { german: string }) => normalizeGerman(w.german);

/**
 * Words he has met: every word of a finished lesson, plus course words already saved on the phone.
 * A review lesson also covers the six lessons before it. Today's new words are not included.
 */
export function knownWords(unit: Unit, lessonsDone: number[], items: Pick<Item, 'german'>[]): Word[] {
  const met = new Set(items.map(key));
  const today = new Set(unit.words.map(key));
  const out = new Map<string, Word>();
  for (const u of UNITS) {
    const all = lessonsDone.includes(u.n) || (unit.review && u.n < unit.n && u.n >= unit.n - 6);
    for (const w of u.words) if (!today.has(key(w)) && (all || met.has(key(w)))) out.set(key(w), w);
  }
  return [...out.values()];
}

const tokens = (s: string): string[] => normalizeGerman(s).split(' ').filter(Boolean);

/** Find the course word that was tested. "Ich heiße David" counts as "Ich heiße". */
export function findWord(words: Word[], german: string): Word | undefined {
  const n = normalizeGerman(german);
  const exact = words.find((w) => key(w) === n);
  if (exact) return exact;
  const said = tokens(german);
  let best: Word | undefined;
  for (const w of words) {
    const len = tokens(w.german).length;
    if (len * 2 < said.length || !` ${n} `.includes(` ${key(w)} `)) continue;
    if (!best || len > tokens(best.german).length) best = w;
  }
  return best;
}

/** People and places the tutor may use in examples. */
export const NAMES = ['David', 'Anna', 'Thomas', 'Berlin', 'München', 'Hamburg', 'Israel', 'Jerusalem', 'Deutschland'];

/** German words in a phrase that are in neither today's nor earlier lessons. */
export function unknownTokens(phrase: string, words: Word[]): string[] {
  const ok = new Set<string>(['der', 'die', 'das', ...NAMES.map((n) => n.toLowerCase())]);
  for (const w of words) for (const t of [...tokens(w.german), ...tokens(w.plural ?? '')]) ok.add(t);
  return [...new Set(tokens(phrase))].filter((t) => !ok.has(t) && !/^\d+$/.test(t));
}
