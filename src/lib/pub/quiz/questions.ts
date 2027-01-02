/**
 * The Quantum Quiz's questions: one line each, the right answer first and
 * three wrong ones after it. Only facts that stay true: no record holders, no
 * "current" anything. bobdub wants the quiz uplifting and stimulating, so no war,
 * crime, illness or disaster either. The panel shuffles the answers.
 *
 * The ledger never reads this file (a sheet says only which were right), so
 * questions can be added or put right at any time. Nobody meets one again until
 * they have had the whole subject. What is asked of Swarm Space comes from its
 * own pages (Settings > Legal & Documentation) and the code, and of MintMe from
 * mintme.com's coin page and help pages, 2 January 2027.
 */
import { QUIZ_SUBJECTS, type QuizSubject } from './quizLedger';

const BANK: Record<QuizSubject, string> = {
  science: `
What is the chemical symbol for gold?|Au|Ag|Gd|Go
Which gas do plants take in from the air to make their food?|Carbon dioxide|Oxygen|Nitrogen|Helium
What is the hardest natural mineral?|Diamond|Quartz|Topaz|Granite
At sea level, water boils at how many degrees Celsius?|100|90|110|212
What is the most common gas in the air we breathe?|Nitrogen|Oxygen|Carbon dioxide|Argon
How many bones does a typical adult human have?|206|186|226|306
Which scientist gave his name to the unit of force?|Newton|Watt|Volta|Ohm
What is the centre of an atom called?|Nucleus|Electron shell|Quark|Molecule
Which metal is liquid at room temperature?|Mercury|Tin|Lead|Zinc
What does a barometer measure?|Air pressure|Temperature|Wind speed|Humidity
What is the largest organ of the human body?|Skin|Liver|Lungs|Brain
Which element has the atomic number 1?|Hydrogen|Helium|Oxygen|Carbon
What is H2O better known as?|Water|Salt|Bleach|Vinegar
Which part of the blood carries oxygen?|Red blood cells|White blood cells|Platelets|Plasma
Table salt is made of sodium and which other element?|Chlorine|Calcium|Iodine|Potassium
What kind of rock forms when lava cools?|Igneous|Sedimentary|Metamorphic|Limestone
Which particle carries a negative electric charge?|Electron|Proton|Neutron|Photon
What is the name for an animal that eats only plants?|Herbivore|Carnivore|Omnivore|Insectivore
What is the pH of pure water at room temperature?|7|1|10|14
Which scientist is known for the equation E = mc²?|Albert Einstein|Isaac Newton|Niels Bohr|Galileo Galilei
Which vitamin does the skin make in sunlight?|Vitamin D|Vitamin C|Vitamin A|Vitamin K
What is the process by which a liquid turns to gas at its surface?|Evaporation|Condensation|Freezing|Sublimation
Steel is mostly made of which metal?|Iron|Copper|Aluminium|Nickel
How many chromosomes does a typical human cell have?|46|23|48|64`,
  space: `
Which planet is closest to the Sun?|Mercury|Venus|Mars|Earth
Which is the largest planet in the Solar System?|Jupiter|Saturn|Neptune|Uranus
Who was the first person to walk on the Moon?|Neil Armstrong|Buzz Aldrin|Yuri Gagarin|Michael Collins
Which planet is known as the Red Planet?|Mars|Venus|Mercury|Jupiter
What kind of object is the Sun?|A star|A planet|A comet|A nebula
Who was the first human in space?|Yuri Gagarin|Alan Shepard|John Glenn|Valentina Tereshkova
About how long does sunlight take to reach the Earth?|8 minutes|8 seconds|8 hours|8 days
What is the name of our galaxy?|The Milky Way|Andromeda|The Whirlpool|The Sombrero
In which year did people first land on the Moon?|1969|1959|1972|1965
Which planet spins on its side, tilted by about 98 degrees?|Uranus|Neptune|Saturn|Mars
What is the name of the largest volcano on Mars?|Olympus Mons|Mauna Kea|Maxwell Montes|Tharsis Peak
Titan is the largest moon of which planet?|Saturn|Jupiter|Uranus|Neptune
Which planet is the hottest in the Solar System?|Venus|Mercury|Mars|Jupiter
What was the name of the first artificial satellite?|Sputnik 1|Explorer 1|Vostok 1|Telstar 1
Who was the first woman in space?|Valentina Tereshkova|Sally Ride|Svetlana Savitskaya|Mae Jemison
Which dwarf planet was counted as the ninth planet until 2006?|Pluto|Ceres|Eris|Haumea
What lies between the orbits of Mars and Jupiter?|The asteroid belt|The Kuiper belt|The Oort cloud|Saturn's rings
What is a shooting star?|A meteor glowing in the air|A star on the move|A passing comet|A distant planet
Which force keeps the planets in orbit round the Sun?|Gravity|Magnetism|Friction|Static electricity
How many planets are in the Solar System?|8|7|9|10
Which comet is seen from Earth about every 76 years?|Halley's Comet|Hale-Bopp|Comet Encke|Shoemaker-Levy 9
What happens in a total solar eclipse?|The Moon hides the Sun|The Earth hides the Moon|The Sun hides the Moon|Venus hides the Sun
Which space telescope was launched from a Space Shuttle in 1990?|Hubble|James Webb|Kepler|Spitzer
Which planet takes about 165 Earth years to go round the Sun?|Neptune|Saturn|Uranus|Jupiter`,
  geography: `
What is the capital of Australia?|Canberra|Sydney|Melbourne|Perth
Which is the largest ocean?|Pacific|Atlantic|Indian|Arctic
In which country are the pyramids of Giza?|Egypt|Mexico|Sudan|Jordan
What is the capital of Canada?|Ottawa|Toronto|Vancouver|Montreal
Which is the smallest country in the world?|Vatican City|Monaco|San Marino|Malta
Mount Everest lies on the border of Nepal and which other place?|Tibet, China|India|Bhutan|Pakistan
Which river flows through London?|Thames|Severn|Mersey|Trent
Which US state is made up entirely of islands?|Hawaii|Florida|Alaska|Rhode Island
What is the capital of Japan?|Tokyo|Osaka|Kyoto|Hiroshima
Which continent is the Sahara Desert in?|Africa|Asia|Australia|South America
Which country has a maple leaf on its flag?|Canada|Norway|Lebanon|Japan
Which European country is shaped like a boot?|Italy|Greece|Portugal|Croatia
What is the capital of Brazil?|Brasília|Rio de Janeiro|São Paulo|Salvador
Machu Picchu is in which country?|Peru|Chile|Mexico|Colombia
Which sea lies between Europe and Africa?|Mediterranean|Baltic|Caspian|Red Sea
In which city is the Brandenburg Gate?|Berlin|Vienna|Munich|Prague
Which line of latitude divides the Earth into north and south?|The Equator|The Prime Meridian|The Tropic of Cancer|The Arctic Circle
What is the capital of Turkey?|Ankara|Istanbul|Izmir|Antalya
Which country is home to the city of Marrakesh?|Morocco|Tunisia|Algeria|Egypt
What is the largest island in the world that is not a continent?|Greenland|Madagascar|Borneo|New Guinea
Which canal joins the Atlantic and Pacific Oceans?|Panama Canal|Suez Canal|Kiel Canal|Corinth Canal
What is the capital of New Zealand?|Wellington|Auckland|Christchurch|Dunedin
Which two large countries share the Iberian Peninsula?|Spain and Portugal|France and Italy|Greece and Albania|Norway and Sweden
In which country would you find the fjord town of Bergen?|Norway|Denmark|Iceland|Finland`,
  history: `
Which ancient people built the first Olympic stadium at Olympia?|The Greeks|The Romans|The Egyptians|The Persians
Who was the first President of the United States?|George Washington|Abraham Lincoln|Thomas Jefferson|John Adams
Who made the first solo non-stop flight across the Atlantic by a woman, in 1932?|Amelia Earhart|Amy Johnson|Bessie Coleman|Harriet Quimby
Which wall came down in November 1989, bringing a divided city back together?|The Berlin Wall|Hadrian's Wall|The Great Wall|The Western Wall
Who painted the ceiling of the Sistine Chapel?|Michelangelo|Raphael|Leonardo da Vinci|Botticelli
Who introduced movable metal type printing to Europe in the 1400s?|Johannes Gutenberg|William Caxton|Galileo Galilei|Leonardo da Vinci
Who wrote what is often called the first computer program, in 1843?|Ada Lovelace|Charles Babbage|Alan Turing|Grace Hopper
In which year did Columbus first reach the Americas?|1492|1392|1592|1776
Which civilisation built Machu Picchu?|The Inca|The Maya|The Aztecs|The Olmecs
The Magna Carta was sealed in 1215 by which king?|John|Henry VIII|Richard I|Edward I
Who invented the World Wide Web in 1989?|Tim Berners-Lee|Bill Gates|Steve Jobs|Vint Cerf
Who was the first woman to win a Nobel Prize?|Marie Curie|Rosalind Franklin|Mother Teresa|Ada Lovelace
In which country did the Industrial Revolution begin?|Britain|Germany|United States|France
Which country gave the Statue of Liberty to the United States?|France|Britain|Spain|Italy
Who gave the "I Have a Dream" speech in 1963?|Martin Luther King Jr.|Rosa Parks|John F. Kennedy|Malcolm X
Which trade route linked China with the Mediterranean for centuries?|The Silk Road|The Amber Road|The Appian Way|The Oregon Trail
In which year did the United States declare independence?|1776|1789|1812|1607
What were the Vikings' long, fast ships called?|Longships|Galleons|Junks|Frigates
Who became South Africa's president in 1994?|Nelson Mandela|Desmond Tutu|F. W. de Klerk|Thabo Mbeki
Who is credited with inventing the telephone in 1876?|Alexander Graham Bell|Thomas Edison|Nikola Tesla|Guglielmo Marconi
Which two brothers made the first powered aeroplane flight in 1903?|The Wright brothers|The Montgolfier brothers|The Lumière brothers|The Grimm brothers
Which period of art and learning takes its name from the French word for "rebirth"?|The Renaissance|The Enlightenment|The Baroque|The Middle Ages
Which stone helped scholars read Egyptian hieroglyphs?|The Rosetta Stone|The Blarney Stone|The Stone of Scone|The Moon Stone
Who discovered penicillin in 1928?|Alexander Fleming|Louis Pasteur|Edward Jenner|Joseph Lister`,
  music: `
How many strings does a standard violin have?|4|5|6|3
Which band recorded "Bohemian Rhapsody"?|Queen|The Beatles|Led Zeppelin|Pink Floyd
Which composer wrote "Clair de Lune"?|Debussy|Ravel|Satie|Chopin
How many keys does a standard piano have?|88|76|96|64
Which city did The Beatles come from?|Liverpool|Manchester|London|Birmingham
Who is known as the King of Rock and Roll?|Elvis Presley|Chuck Berry|Little Richard|Buddy Holly
Who composed "The Four Seasons"?|Vivaldi|Handel|Haydn|Verdi
Which singer released the album "Thriller"?|Michael Jackson|Prince|Stevie Wonder|Lionel Richie
What does the musical term "forte" mean?|Loud|Quiet|Fast|Slow
Which instrument did Jimi Hendrix play?|Guitar|Drums|Piano|Trumpet
Which family of instruments does the trumpet belong to?|Brass|Woodwind|Strings|Percussion
Which Swedish group won Eurovision in 1974 with "Waterloo"?|ABBA|Roxette|Ace of Base|Europe
Who sang "Like a Rolling Stone"?|Bob Dylan|Mick Jagger|Neil Young|Johnny Cash
Which composer wrote "Ode to Joy" into his Ninth Symphony?|Beethoven|Brahms|Wagner|Liszt
Which singer was born Farrokh Bulsara?|Freddie Mercury|George Michael|David Bowie|Elton John
How many musicians play in a quartet?|4|3|5|8
Which ballet by Tchaikovsky is a Christmas favourite?|The Nutcracker|Swan Lake|Giselle|The Firebird
Which reggae singer recorded "No Woman, No Cry"?|Bob Marley|Jimmy Cliff|Peter Tosh|Toots Hibbert
Which instrument has pedals, strings and is plucked with both hands while seated?|Harp|Cello|Accordion|Organ
Who wrote the opera "The Magic Flute"?|Mozart|Puccini|Rossini|Bizet
Which band made the album "The Dark Side of the Moon"?|Pink Floyd|Genesis|The Who|Deep Purple
Which Scottish instrument is played by squeezing a bag of air?|Bagpipes|Fiddle|Tin whistle|Bodhrán
Who sang "Respect" in 1967 and became the Queen of Soul?|Aretha Franklin|Diana Ross|Tina Turner|Etta James
What is a group of singers usually called?|Choir|Orchestra|Troupe|Cast`,
  screen: `
Which film has a boy befriend a small alien who wants to phone home?|E.T. the Extra-Terrestrial|Close Encounters of the Third Kind|Cocoon|Flight of the Navigator
Who directed "Jurassic Park"?|Steven Spielberg|George Lucas|James Cameron|Ridley Scott
In "Star Wars", who is Luke Skywalker's father?|Darth Vader|Obi-Wan Kenobi|Yoda|Han Solo
Which toy cowboy is a hero of "Toy Story"?|Woody|Buzz|Jessie|Rex
What is the name of the hobbit who carries the Ring to Mordor?|Frodo|Bilbo|Pippin|Merry
Which colour pill does Neo take in "The Matrix"?|Red|Blue|Green|White
Which animated film is about a clownfish looking for his son?|Finding Nemo|Shark Tale|The Little Mermaid|Moana
In which fictional country do Black Panther's people live?|Wakanda|Genosha|Latveria|Zamunda
Which actor played Jack in the 1997 film "Titanic"?|Leonardo DiCaprio|Brad Pitt|Matt Damon|Johnny Depp
What is the name of the coffee house in "Friends"?|Central Perk|Monk's|The Peach Pit|Café Nervosa
Which family lives at 742 Evergreen Terrace?|The Simpsons|The Flintstones|The Griffins|The Jetsons
Which time machine do the Doctor and friends travel in?|The TARDIS|The DeLorean|The Enterprise|The Nautilus
Which car is turned into a time machine in "Back to the Future"?|DeLorean|Mustang|Corvette|Cadillac
What is the name of the snowman in "Frozen"?|Olaf|Sven|Kristoff|Hans
In "Mary Poppins", which long word do you say when you don't know what to say?|Supercalifragilisticexpialidocious|Abracadabra|Hakuna matata|Bibbidi-bobbidi-boo
Which wizard school does Harry Potter attend?|Hogwarts|Durmstrang|Beauxbatons|Brakebills
What is the name of Sherlock Holmes's friend and fellow lodger?|Dr Watson|Inspector Lestrade|Professor Moriarty|Mycroft
Which starship did Captain Kirk command?|Enterprise|Voyager|Defiant|Discovery
In "The Wizard of Oz", what is Dorothy's dog called?|Toto|Lassie|Rex|Benji
Which studio made "Spirited Away"?|Studio Ghibli|Pixar|DreamWorks|Aardman
Who played the title role in the 1964 film "Mary Poppins"?|Julie Andrews|Audrey Hepburn|Judy Garland|Debbie Reynolds
What is the robot maid called in "The Jetsons"?|Rosie|Dot|Judy|Jane
In "The Lion King", what is Simba's father called?|Mufasa|Scar|Rafiki|Zazu
In "Up", what lifts Carl's house into the sky?|Balloons|A rocket|A crane|Birds`,
  words: `
Who wrote "Romeo and Juliet"?|William Shakespeare|Charles Dickens|Christopher Marlowe|John Milton
Which book begins with Bilbo Baggins's unexpected party?|The Hobbit|The Silmarillion|The Two Towers|Watership Down
Who wrote "Pride and Prejudice"?|Jane Austen|Charlotte Brontë|Mary Shelley|George Eliot
Who created the detective Hercule Poirot?|Agatha Christie|Arthur Conan Doyle|Dorothy L. Sayers|Raymond Chandler
What is the name of the whale hunter in "Moby-Dick"?|Captain Ahab|Captain Nemo|Long John Silver|Captain Flint
Who wrote the "Foundation" stories and the Three Laws of Robotics?|Isaac Asimov|Arthur C. Clarke|H. G. Wells|Ray Bradbury
What do you call a word spelled the same forwards and backwards?|Palindrome|Anagram|Acronym|Synonym
Who wrote "Frankenstein"?|Mary Shelley|Bram Stoker|Edgar Allan Poe|Robert Louis Stevenson
How many lines does a sonnet have?|14|12|16|10
Which boy never grows up in J. M. Barrie's story?|Peter Pan|Oliver Twist|Tom Sawyer|Huckleberry Finn
What is a word with the opposite meaning to another called?|Antonym|Synonym|Homonym|Pseudonym
Who wrote "A Christmas Carol"?|Charles Dickens|Thomas Hardy|Oscar Wilde|Rudyard Kipling
Which animal does Alice follow down the hole?|A white rabbit|A Cheshire cat|A dormouse|A hedgehog
What is the first letter of the Greek alphabet?|Alpha|Beta|Omega|Delta
Who wrote "The Lion, the Witch and the Wardrobe"?|C. S. Lewis|J. R. R. Tolkien|Roald Dahl|Philip Pullman
In which language did Cervantes write "Don Quixote"?|Spanish|Italian|French|Portuguese
A haiku traditionally has how many syllables?|17|14|21|10
Who owns the chocolate factory in Roald Dahl's book?|Willy Wonka|Charlie Bucket|Augustus Gloop|Mr Slugworth
What does the word "bibliophile" mean?|A lover of books|A lover of wine|A fear of books|A maker of maps
What is a group of three related books called?|A trilogy|A triplet|A tripod|A trio
"Once upon a midnight dreary" begins which poem by Poe?|The Raven|Annabel Lee|The Bells|Lenore
Who is the faithful servant of Don Quixote?|Sancho Panza|Figaro|Passepartout|Jeeves
Which hero of Greek myth took ten years to sail home from Troy?|Odysseus|Achilles|Hercules|Jason
Who wrote "Twenty Thousand Leagues Under the Seas"?|Jules Verne|Victor Hugo|Alexandre Dumas|H. G. Wells`,
  sport: `
How many players from one team are on the pitch in football (soccer)?|11|10|9|12
How many rings are on the Olympic flag?|5|4|6|7
In chess, which piece can only move diagonally?|Bishop|Rook|Knight|King
What is the highest score with one dart?|60|50|100|20
In which sport would you perform a slam dunk?|Basketball|Volleyball|Tennis|Handball
How long is a marathon, to the nearest kilometre?|42|40|26|50
How many holes are played in a full round of golf?|18|9|12|21
What is a score of zero called in tennis?|Love|Nil|Duck|Blank
How many squares are on a chessboard?|64|48|81|100
Which city hosted the first modern Olympic Games in 1896?|Athens|Paris|London|Rome
How many cards are in a standard pack, without jokers?|52|48|54|56
What colour jersey does the leader of the Tour de France wear?|Yellow|Green|White|Pink
In snooker, how many points is the black ball worth?|7|5|6|8
Which sport is played at Wimbledon?|Tennis|Cricket|Croquet|Golf
How many pins are set up at the start of a frame in tenpin bowling?|10|9|12|8
In which game do you shout "Checkmate"?|Chess|Backgammon|Draughts|Go
In baseball, how many strikes make an out?|3|2|4|5
What do you call three strikes in a row in bowling?|A turkey|A hat trick|A birdie|A double
Which martial art's name means "the gentle way"?|Judo|Karate|Taekwondo|Kendo
How many players are in a rugby union team on the field?|15|13|11|12
What is the most valuable piece of property on the London Monopoly board?|Mayfair|Park Lane|Oxford Street|Piccadilly
In golf, what is one stroke under par called?|Birdie|Eagle|Bogey|Albatross
How many points is a touchdown worth in American football?|6|7|3|5
Which game uses the words "double top"?|Darts|Dominoes|Snooker|Poker`,
  food: `
Which fruit is dried to make raisins?|Grapes|Plums|Apricots|Figs
What is the main ingredient of guacamole?|Avocado|Tomato|Cucumber|Peas
Which country does feta cheese come from?|Greece|Italy|France|Spain
Which grain is used to make sake?|Rice|Barley|Wheat|Corn
What gives beer its bitter taste?|Hops|Yeast|Malt|Sugar
Which nut is used to make marzipan?|Almond|Walnut|Hazelnut|Cashew
What is tofu made from?|Soybeans|Chickpeas|Rice|Milk
Which spice comes from the crocus flower?|Saffron|Turmeric|Paprika|Cumin
Which Italian city is the home of the Margherita pizza?|Naples|Rome|Milan|Venice
What is the main ingredient of hummus?|Chickpeas|Lentils|Aubergine|White beans
Which fruit is the spirit Calvados made from?|Apples|Cherries|Grapes|Plums
What makes bread rise?|Yeast|Salt|Butter|Gluten
Which drink is made from fermented honey?|Mead|Cider|Perry|Stout
Sauerkraut is made from which vegetable?|Cabbage|Turnip|Cauliflower|Leek
Which bean is chocolate made from?|Cacao|Coffee|Vanilla|Carob
What is sushi rice usually seasoned with?|Vinegar|Soy sauce|Lemon juice|Mustard
Which pasta's name means "little worms" in Italian?|Vermicelli|Penne|Farfalle|Linguine
Which vegetable makes your eyes water when you cut it?|Onion|Carrot|Potato|Celery
From which plant is tequila made?|Agave|Aloe vera|Sugar cane|Prickly pear
Baba ganoush is made mainly from which vegetable?|Aubergine (eggplant)|Courgette (zucchini)|Pumpkin|Beetroot
Which country did the croissant's ancestor, the kipferl, come from?|Austria|France|Belgium|Italy
What is a dried plum called?|Prune|Raisin|Sultana|Date
Which meat is used in traditional shepherd's pie?|Lamb|Beef|Pork|Chicken
Parmesan, brie and cheddar are all kinds of what?|Cheese|Bread|Sausage|Wine`,
  animals: `
What is the largest animal that has ever lived?|Blue whale|African elephant|Megalodon|Brachiosaurus
How many legs does a spider have?|8|6|10|12
What is a baby kangaroo called?|Joey|Kit|Cub|Calf
Which bird lays the largest egg of any living bird?|Ostrich|Emu|Albatross|Condor
How many hearts does an octopus have?|3|1|2|8
Which is the fastest land animal?|Cheetah|Lion|Pronghorn|Greyhound
What do pandas mostly eat?|Bamboo|Fish|Berries|Eucalyptus
Which mammal can truly fly?|Bat|Flying squirrel|Sugar glider|Colugo
What is a group of wolves called?|Pack|Herd|Pride|Flock
Which insect makes honey?|Bee|Wasp|Ant|Beetle
Which bird can fly backwards?|Hummingbird|Swallow|Kestrel|Robin
What is a female fox called?|Vixen|Hind|Doe|Sow
Which animal has black and white stripes?|Zebra|Okapi|Ocelot|Giraffe
Which reptile can change colour and move its eyes separately?|Chameleon|Gecko|Iguana|Tortoise
What is a group of lions called?|Pride|Pack|Troop|Gaggle
How many stomach chambers does a cow have?|4|2|3|6
Which bee lays the eggs in a hive?|The queen|The worker|The drone|The scout
Which animal builds dams in rivers?|Beaver|Otter|Muskrat|Badger
What kind of animal is a Komodo dragon?|Lizard|Crocodile|Snake|Fish
Which mammals lay eggs?|Platypuses and echidnas|Koalas and wombats|Bats and shrews|Seals and walruses
What do you call the home of a badger?|Sett|Drey|Holt|Lodge
Which sea creature has five arms and no brain?|Starfish|Squid|Cuttlefish|Crab
What does a caterpillar turn into?|A butterfly or moth|A beetle|A dragonfly|An earthworm
Which black and white bird lives wild in Antarctica and cannot fly?|Penguin|Puffin|Magpie|Auk`,
  swarm: `
What is Swarm Space's own coin called?|SWARM|HIVE|BEE|MESH
What is the living neural network at the heart of Swarm Space called?|Imagination|Inspiration|Intuition|Innovation
Who is the friendly mind you can chat with in the Brain?|Infinity|Eternity|Serenity|Destiny
What is the name of the village pub in the Brain?|The Green Cat & Red Dragon|The Red Cat & Green Dragon|The Raven's Rest|The Drunken Bee
How does Swarm Space share what you post?|Directly between its members' devices|Through one big server|By satellite|By post
How many SWARM can ever exist?|21 million|1 million|100 million|1 billion
What does a block on the SWARM chain aim to take?|30 seconds|30 minutes|10 minutes|3 hours
How many Credits make up 1 SWARM at the base rate?|100|10|50|1,000
What is the most tokens a Creator Token can have?|10,000|1,000|21,000|1,000,000
Which ship can you board beside the village jetty?|The Raven|The Swan|The Albatross|The Kestrel
Which four constellations hang in the Brain's night sky?|Cat, Dragon, Pirate Ship and Flask|Bear, Lion, Eagle and Swan|Fox, Owl, Anchor and Crown|Bee, Flower, Hive and Honey
What does P2P stand for?|Peer to peer|Post to post|Phone to phone|Point to print
What are the villagers' founding eight famous for?|Living by their own daily routines|Winning every quiz|Never leaving the sea|Running the post office
Which planet of the Brain has lava on it?|Cindra|Verdane|Nivara|Terra
Files in Swarm Space are shared in chunks of what size?|1 MiB|1 KiB|100 MiB|1 GiB
What stays with you, and not with a company, when you use Swarm Space?|Your own data|The weather|The electricity bill|The news
Which special program brings SWARM to your computer as an app?|Swarm Browser|Swarm Writer|Hive Mail|Bee Player
What is the bootable system built around Swarm Browser called?|SwarmOS|HiveOS|BeeLinux|MeshOS
What can a walled post be unlocked with?|The creator's own token|A secret handshake|A library card|A loud knock
Which encryption keeps your content private in Swarm Space?|AES-256-GCM|ROT13|Morse code|Pig Latin
What happens to what you do offline once you reconnect?|It syncs with your peers|It disappears|It is printed|It is sent to a bank
How many spiral arms does the Brain's galaxy have?|8|2|4|12
What do villagers share to pay for their evenings out?|A community chest|A credit card|A treasure map|A piggy bank each
What is Bob's Kitty?|The prize pot of this very quiz|The pub's cat|A boat|A constellation`,
  mintme: `
What was the MintMe coin's blockchain called when it began?|Webchain|Mintchain|Coinweb|Netcoin
In which year did MintMe's blockchain launch, as Webchain?|2018|2009|2013|2021
What can anyone make on MintMe, without writing code?|Their own token|Their own phone|Their own browser|Their own bank card
How many units does every MintMe token start with?|10 million|21 million|1 million|100,000
What does it cost to create a token on MintMe?|Nothing|1 bitcoin|100 dollars|A monthly fee
Which hashing algorithm was customised for mining MINTME?|Lyra2|SHA-256|Scrypt|Ethash
What is the ticker of the MintMe coin?|MINTME|MINT|MTM|MME
MintMe mining was designed for which everyday part of a computer?|The CPU|The keyboard|The speaker|The webcam
What does "ASIC-resistant" mean for a coin?|Special mining chips gain little advantage|It works under water|It can't be sent|It has no blocks
Which smart contract platform is MintMe's blockchain compatible with?|Ethereum|Bitcoin|Dogecoin|Litecoin
Can a MintMe token's creator make more units later?|No, the supply is fixed|Yes, every day|Yes, on Fridays|Yes, for a fee
What is a smart contract?|A program that runs on a blockchain|A very short lease|A talking lawyer|A paper with a hologram
What is a MintMe airdrop?|Free tokens given to supporters|A parcel by drone|A price falling|A wireless update
What does a MintMe bounty reward?|Completing a task a creator sets|Waiting the longest|Guessing a password|Logging out
What can a creator offer in a MintMe Token shop?|Goods and services for their tokens|Only T-shirts|Only coffee|Groceries on credit
What does MintMe's Voting feature let token holders do?|Choose between ideas|Change their name|Mine faster|Skip a block
Did MintMe's coin start with an Initial Coin Offering?|No, it had none|Yes, in 2018|Yes, in 2022|Yes, two of them
How long does a MintMe block take, by design?|About 10 seconds|About 10 minutes|About an hour|About a day
What does "minting" a token mean?|Creating it|Cleaning it|Hiding it|Spending it
What protects access to your own crypto wallet?|Its private key|Its nickname|Its colour|Its age
How many words may a wallet's mnemonic phrase have?|12 or 24|3 or 5|50 or 100|Exactly 1
What is a blockchain?|A shared ledger of linked blocks|A lock for bicycles|A chain of shops|A children's toy
What does a blockchain explorer let you do?|Look up blocks and transactions|Travel by train|Draw maps|Scan for stars
What do creators use MintMe posts for?|Sharing news with supporters|Sending parcels|Booking flights|Fixing bugs`,
  llms: `
What does LLM stand for?|Large language model|Long logic machine|Linear learning method|Little language map
What does the T in GPT stand for?|Transformer|Translator|Thinker|Training
Which 2017 paper introduced the Transformer?|Attention Is All You Need|Hello, World|Deep Blue|The Imitation Game
How many authors did "Attention Is All You Need" have?|8|1|3|20
What was the Transformer first built for?|Translating languages|Playing chess|Drawing pictures|Forecasting weather
What are the small pieces of text an LLM reads called?|Tokens|Crumbs|Pixels|Bricks
What does an LLM predict, over and over, to write a sentence?|The next token|The reader's age|The last page|The font
What is the text you give an LLM called?|A prompt|A receipt|A caption|A footnote
What is the "context window" of an LLM?|How much text it can take in at once|The screen it runs on|Its opening hours|A pop-up message
Which mechanism lets a Transformer weigh which words matter to each other?|Attention|Gravity|Friction|Echo
What does a higher "temperature" setting make an LLM's writing?|More varied|Shorter|Warmer to touch|All capitals
What is it called when an LLM states something untrue with confidence?|A hallucination|A daydream|A mirage|An echo
What does "fine-tuning" a model mean?|Training it further on chosen examples|Turning its volume down|Painting it|Restarting it
What are the numbers a model learns during training called?|Parameters|Passwords|Portraits|Postcodes
What is a list of numbers that captures a word's meaning called?|An embedding|An envelope|An emblem|An embargo
What does "few-shot" prompting give the model?|A few examples|A few minutes|A few coins|A few warnings
What does RAG let a model do before it answers?|Look up relevant documents|Clean the screen|Take a rest|Sing
What does AI stand for?|Artificial intelligence|Automatic internet|Advanced ink|Audio input
Which test, proposed in 1950, asks if a machine can pass for human in conversation?|The Turing test|The Newton test|The litmus test|The Lovelace prize
In RLHF, whose feedback helps a model improve?|People's|Its battery's|The weather's|The printer's
Which hardware, first made for video games, trains most large models?|GPUs|Joysticks|Modems|Hard disks
What can a "multimodal" model work with?|More than one kind of data, such as text and images|Only one language|Only numbers|More than one owner
What is asking a model to work "step by step" good for?|Reasoning problems|Saving paper|Charging a phone|Louder answers
Why is it wise to check an LLM's facts?|Even a fluent answer can be wrong|It only speaks Latin|It always jokes|Facts change colour`,
};

export interface QuizQuestion {
  subject: QuizSubject;
  question: string;
  /** The right answer first. */
  answers: [string, string, string, string];
}

/** Every question, by subject. */
export const QUESTIONS: Record<QuizSubject, QuizQuestion[]> = Object.fromEntries(QUIZ_SUBJECTS.map((subject) => [
  subject,
  BANK[subject].trim().split('\n').map((line) => {
    const [question, ...answers] = line.split('|');
    return { subject, question, answers: answers as QuizQuestion['answers'] };
  }),
])) as Record<QuizSubject, QuizQuestion[]>;
