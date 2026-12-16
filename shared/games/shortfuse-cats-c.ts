import type { FuseCategory } from './shortfuse-match.ts';

/** Short Fuse categories: science, body, skills and things. */
export const CATS_C: FuseCategory[] = [
  {
    id: 'elements',
    name: 'Chemical elements',
    common:
      'hydrogen|helium|oxygen|carbon|nitrogen|gold|silver|iron|copper|sodium|calcium|aluminium/aluminum|lead|zinc|uranium|mercury|chlorine|potassium|magnesium|sulfur/sulphur|platinum|tin|neon|silicon|phosphorus',
    uncommon:
      'lithium|fluorine|argon|nickel|titanium|iodine|cobalt|chromium|plutonium|radium|tungsten/wolfram|manganese|boron|beryllium|krypton|xenon|radon|arsenic|bromine|barium|caesium/cesium|strontium|cadmium|bismuth|antimony|palladium|osmium|iridium|polonium|francium|einsteinium|germanium|selenium|vanadium|nobelium|curium|americium|thorium',
    rare: 'scandium|gallium|rubidium|yttrium|zirconium|niobium/columbium|molybdenum|technetium|ruthenium|rhodium|indium|tellurium|lanthanum|cerium|praseodymium|neodymium|promethium|samarium|europium|gadolinium|terbium|dysprosium|holmium|erbium|thulium|ytterbium|lutetium|hafnium|tantalum|rhenium|thallium|astatine|actinium|protactinium|neptunium|berkelium|californium|fermium|mendelevium|lawrencium|rutherfordium|dubnium|seaborgium|bohrium|hassium|meitnerium|darmstadtium|roentgenium|copernicium|nihonium|flerovium|moscovium|livermorium|tennessine|oganesson',
    gem: 'californium',
  },
  {
    id: 'space-bodies',
    name: 'Planets, moons and dwarf planets',
    common: 'Mercury|Venus|Earth|Mars|Jupiter|Saturn|Uranus|Neptune|Pluto|the Moon/Luna',
    uncommon: 'Titan|Europa|Ganymede|Io|Callisto|Phobos|Deimos|Ceres|Eris|Triton|Charon|Enceladus',
    rare: 'Haumea|Makemake|Sedna|Gonggong|Quaoar|Orcus|Mimas|Tethys|Dione|Rhea|Iapetus|Hyperion|Phoebe|Miranda|Ariel|Umbriel|Titania|Oberon|Puck|Nereid|Proteus|Larissa|Galatea|Despina|Thalassa|Naiad|Amalthea|Himalia|Thebe|Metis|Adrastea|Elara|Pasiphae|Sinope|Carme|Ananke|Lysithea|Leda|Pandora|Prometheus|Janus|Epimetheus|Atlas|Pan|Helene|Telesto|Calypso|Nix|Hydra|Kerberos|Styx|Dysnomia|Hiiaka/Hi\'iaka|Namaka|Cordelia|Ophelia|Sycorax|Caliban',
    gem: 'Makemake',
  },
  {
    id: 'constellations',
    name: 'Constellations',
    common:
      'Orion|Ursa Major/Great Bear|Ursa Minor/Little Bear|Cassiopeia|Leo|Scorpius/Scorpio|Gemini|Taurus|Aries|Cancer|Virgo|Libra|Sagittarius|Capricornus/Capricorn|Aquarius|Pisces|Crux/Southern Cross|Draco|Pegasus|Andromeda',
    uncommon:
      'Perseus|Cygnus|Lyra|Aquila|Hercules|Centaurus|Canis Major|Canis Minor|Cepheus|Phoenix|Hydra|Lupus|Lepus|Ophiuchus|Bootes|Corona Borealis|Auriga|Monoceros|Delphinus|Carina|Cetus|Eridanus|Corvus|Lynx|Pavo|Serpens|Triangulum|Vela|Columba|Sagitta',
    rare: 'Antlia|Apus|Ara|Caelum|Camelopardalis|Canes Venatici|Chamaeleon|Circinus|Coma Berenices|Corona Australis|Crater|Dorado|Equuleus|Fornax|Grus|Horologium|Hydrus|Indus|Lacerta|Leo Minor|Mensa|Microscopium|Musca|Norma|Octans|Pictor|Piscis Austrinus|Puppis|Pyxis|Reticulum|Sculptor|Scutum|Sextans|Telescopium|Triangulum Australe|Tucana|Volans|Vulpecula',
    gem: 'Camelopardalis',
  },
  {
    id: 'bones',
    name: 'Bones of the human body',
    common:
      'femur/thigh bone|skull/cranium|rib|vertebra/vertebrae/backbone|mandible/jawbone/lower jaw|clavicle/collarbone|patella/kneecap|pelvis|tibia/shinbone|fibula|humerus|sternum/breastbone|scapula/shoulder blade|radius|ulna',
    uncommon:
      'maxilla/upper jaw|coccyx/tailbone|sacrum|phalanx/phalanges/finger bone/toe bone|metacarpal|metatarsal|carpal/wrist bone|tarsal|calcaneus/heel bone|stapes/stirrup|incus/anvil|malleus/hammer|ilium|ischium|pubis/pubic bone|atlas|axis|frontal bone|occipital bone|parietal bone|temporal bone|nasal bone|zygomatic bone/cheekbone|talus/ankle bone|hip bone/coxal bone/innominate bone/os coxae|sphenoid',
    rare: 'hyoid|ethmoid|vomer|lacrimal bone|palatine bone|inferior nasal concha|scaphoid|lunate|triquetrum|pisiform|trapezium|trapezoid|capitate|hamate|navicular|cuboid|cuneiform|sesamoid|cervical vertebra/cervical vertebrae|thoracic vertebra/thoracic vertebrae|lumbar vertebra/lumbar vertebrae|sutural bone/wormian bone',
    gem: 'hyoid',
  },
  {
    id: 'body-parts',
    name: 'Parts of the body',
    common:
      'head|hair|eye|ear|nose|mouth|lip|tooth/teeth|tongue|neck|shoulder|arm|elbow|wrist|hand|finger|thumb|chest|stomach|belly/tummy/abdomen|back|hip|leg|knee|foot/feet|toe|heart|brain|lung|liver|kidney|skin|face|chin|cheek|forehead|eyebrow|eyelash|nail/fingernail/toenail|ankle|heel|waist|navel/belly button',
    uncommon:
      'eyelid|nostril|jaw|throat|armpit/underarm|palm|knuckle|thigh|calf|shin|buttock/bottom/bum/backside|gums|scalp|temple|pupil|iris|retina|eardrum|intestine/gut/bowel|small intestine|large intestine|bladder|pancreas|spleen|appendix|gallbladder|oesophagus/esophagus/food pipe/gullet|windpipe/trachea|larynx/voice box|tonsil|artery|vein|muscle|nerve|spinal cord|uterus/womb|ovary|prostate|thyroid|sole|forearm|cornea|lens|diaphragm|kneecap|biceps|triceps|bone marrow|lymph node|earlobe',
    rare: 'philtrum|hypothalamus|pituitary gland|pineal gland|thymus|adrenal gland|cerebellum|cerebrum|medulla oblongata|hippocampus|amygdala|duodenum|jejunum|ileum|caecum/cecum|rectum|colon|epiglottis|uvula|septum|cochlea|alveolus/alveoli|bronchus/bronchi|aorta|ventricle|atrium|tendon|ligament|cartilage|Achilles tendon|cuticle|lunula|nape|sclera|optic nerve|eustachian tube|sinus|glabella|tragus|hamstring|quadriceps|gluteus maximus|instep|carotid artery',
    gem: 'philtrum',
  },
  {
    id: 'gems',
    name: 'Gemstones and minerals',
    common:
      'diamond|ruby|emerald|sapphire|pearl|amethyst|topaz|opal|jade|quartz|garnet|turquoise|amber|coral|onyx',
    uncommon:
      'aquamarine|agate|jasper|lapis lazuli|peridot|tourmaline|citrine|moonstone|tanzanite|malachite|obsidian|mica|feldspar|calcite|gypsum|talc|graphite|pyrite/fool\'s gold|hematite/haematite|magnetite|halite/rock salt|fluorite/fluorspar|beryl|zircon|alexandrite|bloodstone|tiger\'s eye/tiger eye|carnelian/cornelian|rose quartz|gold|silver|cat\'s eye|marble|granite',
    rare: 'painite|spinel|kunzite|morganite|iolite|larimar|labradorite|sunstone|rhodochrosite|rhodonite|sodalite|azurite|chrysocolla|chalcedony|chrysoprase|sardonyx|aventurine|amazonite|apatite|tsavorite|demantoid|andalusite|kyanite|staurolite|serpentine|jet|ammolite|benitoite|taaffeite|cinnabar|galena|corundum|olivine|orthoclase|dolomite|barite/baryte|celestine/celestite|selenite|aragonite|smithsonite|wulfenite|vanadinite|cassiterite|chalcopyrite|bornite/peacock ore|sphalerite|stibnite|realgar|orpiment|rutile|ilmenite|chromite|wolframite|scheelite|hornblende|augite|muscovite|biotite|kaolinite|moldavite|jadeite|nephrite|chrysoberyl|smoky quartz|heliodor|tektite|prehnite|charoite|sugilite|bauxite',
    gem: 'painite',
  },
  {
    id: 'units',
    name: 'Units of measurement',
    common:
      'metre/meter|kilometre/kilometer|centimetre/centimeter|millimetre/millimeter|gram/gramme|kilogram/kilo|litre/liter|millilitre/milliliter|second|minute|hour|day|week|month|year|inch|foot/feet|yard|mile|pound/lb|ounce/oz|degree|volt|watt|ampere/amp|calorie|ton',
    uncommon:
      'tonne/metric ton|gallon|pint|quart|cup|teaspoon|tablespoon|acre|hectare|kelvin|degree Celsius/celsius/centigrade|degree Fahrenheit/fahrenheit|joule|newton|hertz|ohm|byte|kilobyte|megabyte|gigabyte|terabyte|bit|pixel|knot|light year|decibel|kilowatt|horsepower|kilowatt hour|nanometre/nanometer|micrometre/micrometer/micron|milligram|stone|carat/karat|decade|century|millennium|millisecond|nautical mile|kilocalorie|fortnight|tola|bigha',
    rare: 'barn|pascal|bar|atmosphere|mole|candela|lumen|lux|coulomb|farad|tesla|weber|henry|siemens|gray/grey|sievert|becquerel|fathom|furlong|league|cubit|hand|rod/perch/pole|chain|bushel|peck|gill|dram|grain|hundredweight|barrel|astronomical unit|parsec|angstrom|electronvolt|British thermal unit/BTU|erg|dyne|poise|radian|steradian|mach|petabyte|nanosecond|microsecond|megawatt|gigawatt|decilitre/deciliter|centilitre/centiliter|maund|seer|point|pica|span|smoot|jiffy|torr|curie|roentgen|rem|kip|slug|fluid ounce',
    gem: 'barn',
  },
  {
    id: 'shapes',
    name: 'Shapes (2D and 3D)',
    common:
      'circle|square|triangle|rectangle|oval|star|heart|diamond|pentagon|hexagon|octagon|cube|sphere|cone|cylinder|pyramid|crescent',
    uncommon:
      'rhombus|parallelogram|trapezium/trapezoid|kite|ellipse|semicircle|heptagon/septagon|nonagon|decagon|dodecagon|cuboid|prism|triangular prism|tetrahedron|octahedron|dodecahedron|icosahedron|hemisphere|ellipsoid|torus/doughnut/donut|cross|quadrilateral|polygon|right triangle/right-angled triangle|equilateral triangle|isosceles triangle|scalene triangle|sector|annulus/ring|spiral|pentagram|arrow|helix',
    rare: 'Möbius strip/mobius band|hendecagon/undecagon|icosagon|chiliagon|trefoil|quatrefoil|lune|deltoid|astroid|cardioid|lemniscate|rhomboid|frustum|antiprism|paraboloid|hyperboloid|rhombicuboctahedron|cuboctahedron|truncated icosahedron|rhombohedron|parallelepiped|bipyramid|spheroid|ovoid|superellipse|Reuleaux triangle|gömböc|Klein bottle|catenoid|hexagram/Star of David|octagram|vesica piscis|arbelos|pentagonal prism|hexagonal prism|square pyramid|tetrakaidecahedron|tesseract|segment|obround|squircle',
    gem: 'Möbius strip',
  },
  {
    id: 'colours',
    name: 'Colours and shades',
    common:
      'red|blue|green|yellow|orange|purple|pink|black|white|brown|grey/gray|gold|silver|violet|indigo',
    uncommon:
      'maroon|navy/navy blue|turquoise|teal|cyan|magenta|beige|cream|ivory|lavender|lilac|mauve|crimson|scarlet|burgundy|olive|lime|mint|peach|coral|salmon|tan|khaki|mustard|aqua|sky blue|royal blue|emerald|ruby|amber|bronze|copper|charcoal|fuchsia|plum|rose|sea green|saffron|off-white|sapphire|hot pink|baby pink|baby blue|electric blue',
    rare: 'puce|vermilion/vermillion|ochre/ocher|sienna|burnt sienna|umber|chartreuse|taupe|ecru|mahogany|chestnut|auburn|russet|rust|cobalt|ultramarine|periwinkle|cerulean|azure|cornflower blue|powder blue|midnight blue|Prussian blue|sepia|cinnabar|carmine|cerise|magnolia|eggshell|champagne|sage|jade|forest green|bottle green|olive drab|hunter green|viridian|celadon|aquamarine|aubergine/eggplant|wine|claret|oxblood|heliotrope|thistle|orchid|amethyst|mulberry|gunmetal|slate|pewter|ash|platinum|ebony|jet|onyx|alabaster|chocolate|coffee|caramel|butterscotch|buff|fawn|sand|honey|lemon|canary yellow|apricot|tangerine|terracotta|brick red|cherry|cardinal|blush|glaucous|International Klein Blue|duck egg blue|tea green|primrose|zaffre|gamboge|lapis|smalt|xanadu',
    gem: 'puce',
  },
  {
    id: 'programming',
    name: 'Programming languages',
    common:
      'Python|Java|JavaScript/JS|C|C plus plus/cpp|C sharp/csharp|PHP|Ruby|Swift|Go/golang|SQL|Kotlin|TypeScript|Rust|R',
    uncommon:
      'Perl|Scala|Haskell|MATLAB|Visual Basic/VB|BASIC|Fortran|COBOL|Pascal|Lisp|Dart|Lua|Julia|Assembly/assembly language/asm|Objective-C|Bash/shell script|PowerShell|Scratch|Delphi|Groovy|Elixir|Erlang|Clojure|F sharp/fsharp|Prolog|Ada|Logo|Solidity|VBA',
    rare: 'LOLCODE|Smalltalk|Simula|ALGOL|APL|Forth|OCaml|Elm|Crystal|Nim|Zig|D|Racket|Scheme|Common Lisp|Tcl|AWK|PL/I|RPG|Modula-2|Oberon|Eiffel|Rexx|J|Hack|Haxe|Vala|Apex|ABAP|SAS|Mojo|Carbon|Raku|Chapel|Idris|Agda|Lean|Whitespace|Befunge|Malbolge|Piet|Shakespeare|Chef|CoffeeScript|Verilog|VHDL|Standard ML/SML|Miranda|Sed|Gleam|Wolfram Language/Mathematica|Pony|ActionScript|ColdFusion|Ballerina|Q sharp|Starlark|Fantom|Io',
    gem: 'LOLCODE',
  },
  {
    id: 'greek-myth',
    name: 'Greek gods, goddesses and heroes',
    common:
      'Zeus|Hera|Poseidon|Hades|Athena/Athene|Apollo|Artemis|Ares|Aphrodite|Hermes|Heracles/Hercules|Achilles|Perseus|Odysseus/Ulysses|Dionysus|Hephaestus|Demeter|Eros',
    uncommon:
      'Hestia|Persephone|Gaia/Gaea|Uranus/Ouranos|Cronus/Kronos|Rhea|Prometheus|Atlas|Theseus|Jason|Orpheus|Hector|Ajax|Agamemnon|Menelaus|Helios|Selene|Eos|Nike|Pan|Hecate/Hekate|Nemesis|Tyche|Hypnos|Thanatos|Morpheus|Nyx|Iris|Hebe|Asclepius/Asklepios|Bellerophon|Helen of Troy/Helen|Aeneas|Triton|Psyche|Medea',
    rare: 'Kratos|Atalanta|Calliope|Clio|Erato|Euterpe|Melpomene|Polyhymnia|Terpsichore|Thalia|Urania|Oceanus|Tethys|Hyperion|Theia|Coeus|Phoebe|Mnemosyne|Themis|Crius|Iapetus|Epimetheus|Leto|Metis|Chaos|Erebus|Tartarus|Pontus|Ananke|Chronos|Meleager|Castor|Pollux/Polydeuces|Cadmus|Peleus|Diomedes|Patroclus|Hippolyta|Penthesilea|Aeolus|Boreas|Zephyrus|Notus|Eurus|Proteus|Nereus|Amphitrite|Thetis|Harmonia|Deimos|Phobos|Eris|Enyo|Bia|Zelus|Hygieia|Panacea|Ganymede|Clotho|Lachesis|Atropos|Charon|Aglaea|Euphrosyne|Hymen/Hymenaios|Priam|Tithonus|Aristaeus|Plutus|Astraea|Nereids|Pallas|Triptolemus|Achelous',
    gem: 'Kratos',
  },
  {
    id: 'mythical-creatures',
    name: 'Mythical creatures',
    common:
      'dragon|unicorn|mermaid|phoenix|vampire|werewolf|fairy/faerie|ghost|zombie|troll|goblin|giant|elf/elves|dwarf/dwarves|centaur|griffin/gryphon/griffon|Pegasus|yeti/abominable snowman|Bigfoot/Sasquatch|Loch Ness Monster/Nessie|minotaur|cyclops|hydra|kraken|genie/djinn/jinn',
    uncommon:
      'sphinx|basilisk|chimera|banshee|leprechaun|gnome|ogre|pixie|hobgoblin|siren|harpy|satyr|faun|nymph|golem|wendigo|chupacabra|Cerberus|kitsune|thunderbird|merman|selkie|kelpie|hippogriff|cockatrice|wyvern|gargoyle|imp|mummy|naga|garuda|rakshasa|sea serpent|Medusa|gorgon|manticore|valkyrie|roc|leviathan|ghoul|ifrit|werecat|nine-tailed fox',
    rare: 'jackalope|makara|yali|vetala/betaal|Airavata|Kamadhenu|kinnara|gandharva|yaksha|Mothman|bunyip|kappa|tengu|oni|qilin/kirin|nian|baku|jorogumo|yuki-onna|Fenrir|Jormungandr|Sleipnir|draugr|Nidhogg|lamia|empusa|Scylla|Charybdis|Typhon|Echidna|Ladon|hellhound|black dog|will-o\'-the-wisp|brownie|boggart|bogeyman/boogeyman|changeling|dullahan|pooka/puca|tikbalang|aswang|manananggal|yowie|skinwalker|mokele-mbembe|tarasque|amphisbaena|simurgh|ziz|behemoth|bahamut|lamassu/shedu|ammit|bennu|wraith|lich|revenant|nuckelavee|Jersey Devil|ningyo|hippocampus|alicorn|dryad|naiad|kobold|bakeneko|tanuki|sylph|Bake-kujira|peryton|ophiotaurus|wolpertinger|zaratan|catoblepas|ahuizotl|Jatayu|Sharabha',
    gem: 'jackalope',
  },
  {
    id: 'instruments',
    name: 'Musical instruments',
    common:
      'piano|guitar|violin|drum|flute|trumpet|saxophone/sax|cello|keyboard|harp|clarinet|trombone|tabla|sitar|harmonium|xylophone|tambourine|ukulele|bass guitar|triangle|recorder|accordion|bagpipes|organ',
    uncommon:
      'double bass/contrabass/upright bass|viola|oboe|bassoon|French horn/horn|tuba|cornet|bugle|banjo|mandolin|harmonica/mouth organ|synthesizer/synth|cymbal|gong|bongo|conga|castanets|maracas|glockenspiel|marimba|vibraphone|timpani/kettle drum|snare drum|bass drum|piccolo|harpsichord|lute|lyre|panpipes/pan flute|didgeridoo|steel drum/steelpan|kazoo|veena|sarod|santoor|shehnai|mridangam|dhol|dholak|bansuri|sarangi|tanpura|flugelhorn|euphonium|sousaphone|cowbell|ocarina|zither|djembe|cajon|theremin|melodica|celesta|bells|electric guitar',
    rare: 'hurdy-gurdy|sackbut|crumhorn|shawm|cor anglais/English horn|contrabassoon|oud|bouzouki|balalaika|koto|shamisen|erhu|pipa|guzheng|kalimba/thumb piano/mbira|kora|handpan/hang|nyckelharpa|dulcimer|autoharp|concertina|bandoneon|mellophone|ophicleide|serpent|theorbo|viola da gamba/viol|rebec|psaltery|tin whistle/penny whistle|jaw harp/mouth harp|washboard|spoons|ghatam|kanjira|morsing|ektara|pungi/been|nadaswaram|jal tarang|pakhavaj|dhak|shankh/conch|ravanahatha|duduk|zurna|darbuka|tabor|cimbalom|glass harmonica|waterphone|vibraslap|flexatone|slapstick/whip|clavichord|spinet|virginal|keytar|stylophone|mellotron|ondes Martenot|tubular bells/chimes|rainstick|guiro|cabasa|claves|agogo|berimbau|charango|uilleann pipes|sheng|suona|dizi|shakuhachi|taiko|biwa|angklung|bodhran|chenda|edakka|thavil|udukku|santur|kanun/qanun|sanxian|banhu|lyra',
    gem: 'hurdy-gurdy',
  },
  {
    id: 'music-genres',
    name: 'Music genres',
    common:
      'pop|rock|jazz|hip hop/rap|classical|country|blues|reggae|heavy metal/metal|folk|R&B/RnB/rhythm and blues|disco|punk/punk rock|soul|gospel|opera|techno|K-pop|Bollywood/filmi|house|indie|electronic|EDM/electronic dance music',
    uncommon:
      'funk|grunge|ska|bluegrass|dubstep|trance|reggaeton|emo|alternative rock/alternative/alt rock|hard rock|psychedelic rock|progressive rock/prog rock|soft rock|glam rock|rock and roll/rock n roll|new wave|synth-pop|Motown|swing|big band|bebop|ragtime|flamenco|bossa nova|samba|salsa|tango|afrobeat/afrobeats|dancehall|drum and bass/dnb|garage/UK garage|grime|drill|trap|lo-fi|ambient|lounge|easy listening|new age|world music|Carnatic|Hindustani classical|qawwali|ghazal|bhangra|Sufi|bhajan|baroque|chamber music|a cappella|barbershop|doo-wop|jazz fusion/fusion|smooth jazz|death metal|J-pop|country and western',
    rare: 'sea shanty|black metal|thrash metal|nu metal|metalcore|hardcore|post-punk|post-rock|shoegaze|Britpop|C-pop|Cantopop|Mandopop|enka|city pop|chiptune|vaporwave|synthwave|Eurodance|Eurobeat|Italo disco|krautrock|industrial|gothic rock/goth|darkwave|trip hop|breakbeat|big beat|hardstyle|happy hardcore|gabber|psytrance/goa trance|deep house|acid house|tech house|progressive house|electro|IDM|downtempo|chillout|dub|roots reggae|ska punk|rocksteady|calypso|soca|zouk|kompa|merengue|bachata|cumbia|mariachi|ranchera|norteño|tejano|fado|rebetiko|klezmer|polka|schlager|chanson|highlife|juju|mbalax|soukous|kwaito|amapiano|gqom|bongo flava|rai|Americana|honky-tonk|outlaw country|western swing|Cajun|zydeco|Dixieland|cool jazz|free jazz|hard bop|acid jazz|grindcore|doom metal|power metal|folk rock|skiffle|surf rock|rockabilly|emo rap|cloud rap|bhojpuri|lavani|baul|Rabindra Sangeet|thumri|khayal|dhrupad|Gregorian chant|madrigal|minimalism|musique concrète|lieder|baile funk|axé|forró|sertanejo|tropicália|plena|bomba|dub techno|UK drill|phonk|hyperpop|bedroom pop',
    gem: 'sea shanty',
  },
  {
    id: 'dances',
    name: 'Dances and dance styles',
    common:
      'salsa|tango|waltz|ballet|hip hop|breakdance/breaking|bhangra|garba|disco|tap dance/tap|contemporary|belly dance|flamenco|samba|cha-cha/cha-cha-cha|foxtrot|Macarena|twist|moonwalk|line dancing|square dance|Zumba|rumba|jive|conga|limbo|kathak|Bharatanatyam/Bharatnatyam',
    uncommon:
      'Kathakali|Kuchipudi|Odissi|Manipuri|Mohiniyattam|Sattriya|ghoomar|lavani|dandiya/dandiya raas|kalbelia|Bihu|chhau|Yakshagana|giddha|quickstep|paso doble|mambo|merengue|bachata|Lindy Hop|swing|Charleston|polka|can-can|Irish dance/Irish step dance|clog dancing/clogging|Morris dance|ceilidh|Highland dance|hula|capoeira|krumping|popping|locking|voguing|shuffle|floss|jazz dance|modern dance|ballroom|kizomba|lambada|hokey cokey/hokey pokey|chicken dance|jitterbug|boogie-woogie|minuet|jig|reel|tarantella|lion dance|dragon dance|fan dance|Bollywood dance|freestyle|Gangnam Style',
    rare: 'haka|tinikling|Dollu Kunitha|kolattam|Gotipua|koli|Raut Nacha|nati|Theyyam|Garadi|Dappu|Chholiya|Jhumar|Gaur Maria|Bamboo dance/Cheraw|Kaksar|Lezim|Fugdi|Bagurumba|Padayani|Oppana|Thiruvathirakali|shimmy|gavotte|sarabande|allemande|courante|bourrée|gigue|hornpipe|mazurka|polonaise|quadrille|cotillion|galliard|pavane|fandango|jota|sevillanas|sardana|hora|hopak/gopak|kazachok|csárdás|sirtaki/Zorba|dabke|sema/whirling|kecak|legong|bon odori|butoh|gumboot dance|pantsula|kuduro|azonto|coupé-décalé|ndombolo|sega|cariñosa|maypole dance|stepping|cakewalk|two-step/Texas two-step|cumbia|forró|frevo|maxixe|joropo|marinera|cueca|tutting|waacking|hustle|bunny hop|tinku|bolero|Viennese waltz|mashed potato|loco-motion|stroll|lyrical|bachata sensual|zouk|Dhunuchi|Raibenshe|Kummi|Mayilattam|Karakattam|Puliyattam',
    gem: 'haka',
  },
  {
    id: 'sports',
    name: 'Sports',
    common:
      'cricket|football/soccer/association football|basketball|tennis|badminton|hockey/field hockey|golf|swimming|volleyball|baseball|rugby|boxing|cycling|table tennis/ping pong|kabaddi|wrestling|athletics/track and field|running/sprinting|skiing|motor racing/motorsport/Formula One/F1|surfing|skateboarding|gymnastics|archery|ice hockey|American football/gridiron',
    uncommon:
      'handball|water polo|polo|squash|snooker|billiards|pool/eight-ball|darts|bowling/ten-pin bowling|lawn bowls/bowls|fencing|judo|karate|taekwondo|weightlifting|powerlifting|rowing|canoeing|kayaking|sailing|diving|triathlon|marathon|decathlon|high jump|long jump|triple jump|pole vault|shot put|javelin|discus|hammer throw|hurdles|figure skating|speed skating|snowboarding|bobsleigh/bobsled|luge|skeleton|curling|biathlon|equestrian/horse riding|horse racing|show jumping|dressage|rock climbing/climbing/sport climbing|softball|netball|lacrosse|kho kho|ultimate/ultimate frisbee/frisbee|futsal|beach volleyball|water skiing|windsurfing|skydiving|MMA/mixed martial arts|kickboxing|sumo|sepak takraw|Australian rules football/Aussie rules|pickleball|padel|cheerleading|BMX|mountain biking|motocross|karting/go-karting|ski jumping|cross-country skiing|marathon swimming',
    rare: 'chessboxing/chess boxing|hurling|Gaelic football|camogie|rugby league|rugby union|rugby sevens|korfball|floorball|bandy|shinty|racquetball|real tennis|jai alai/pelota|bocce|pétanque/boules|croquet|trampolining|rhythmic gymnastics|artistic swimming/synchronised swimming/synchronized swimming|orienteering|fell running|parkour|rally/rallying|drag racing|powerboating|dragon boat racing|canoe polo|underwater hockey/octopush|quadball/quidditch|roller derby|roller skating|tug of war|caber toss|sled dog racing/mushing|slalom|mallakhamb|gilli danda|elephant polo|wakeboarding|kitesurfing|paragliding|hang gliding|modern pentathlon/pentathlon|heptathlon|disc golf|sambo|kendo|skeet shooting|bodybuilding|race walking|steeplechase|cyclo-cross|track cycling|BMX freestyle|bouldering|ice climbing|free diving/freediving|cliff diving|snowkiting|sandboarding|bossaball|footvolley|teqball|vallam kali/snake boat race|jallikattu|kambala|buzkashi|kin-ball|cornhole|wife carrying|bog snorkelling|cheese rolling|extreme ironing',
    gem: 'chessboxing',
  },
  {
    id: 'board-games',
    name: 'Board games and card games',
    common:
      'chess|Ludo|Snakes and Ladders/Chutes and Ladders|Monopoly|Scrabble|carrom|checkers/draughts|poker|rummy|solitaire/patience|UNO|bridge/contract bridge|Cluedo/Clue|snap|Go Fish|blackjack/twenty-one/pontoon|backgammon|Trivial Pursuit|Connect Four/Connect 4|Battleship/Battleships|Risk|Pictionary',
    uncommon:
      'Catan/Settlers of Catan|Ticket to Ride|Pandemic|Carcassonne|Go/weiqi/baduk|mancala/pallanguzhi|Chinese checkers|Othello/Reversi|Stratego|Sorry!|Trouble|Mastermind|Guess Who?|The Game of Life/Life|Taboo|Scattergories|Boggle|hearts|spades|crazy eights|old maid|war|cribbage|canasta|gin rummy|baccarat|whist|euchre|cheat/bluff/I doubt it|speed|spit|slapjack|teen patti|twenty-eight/28|three-card brag/brag|Business/Vyapar|Codenames|Exploding Kittens|Dixit|Jenga|Yahtzee|mahjong|dominoes|Operation|Hungry Hungry Hippos|Kerplunk|Top Trumps|happy families|beggar my neighbour|bingo/housie/tambola',
    rare: 'senet|pachisi|chaupar/chaupad|nine men\'s morris/mill|fox and geese|hnefatafl/tafl|Royal Game of Ur/Game of Ur|shogi|xiangqi/Chinese chess|janggi|makruk|oware/awale|bao|halma|Parcheesi|Diplomacy|Axis and Allies|Twilight Imperium|Terraforming Mars|Wingspan|Azul|Splendor|7 Wonders/Seven Wonders|Dominion|Agricola|Puerto Rico|Power Grid|Love Letter|The Resistance/Avalon|Coup|Munchkin|Magic: The Gathering/Magic|Pokémon Trading Card Game/Pokemon TCG|Yu-Gi-Oh!|Gloomhaven|Scythe|Root|Kingdomino|Sushi Go!|Hanabi|Set|Dobble/Spot It!|piquet|bezique|pinochle|skat|belote|briscola|scopa|mus|durak|Napoleon/nap|rook|sevens/fan tan|Newmarket|chase the ace|hanafuda|Gyan Chaupar/Moksha Patam|Pandemic Legacy|Blokus|Qwirkle|Rummikub|Mousetrap|Ganjifa|Aadu Puli Attam/goats and tigers|Kalah|Arkham Horror|Small World|Betrayal at House on the Hill|Cranium|Mille Bornes|Skip-Bo|Phase 10|Rat-a-Tat Cat|Bang!|Citadels|Patchwork|Jaipur|Lost Cities|Everdell|Cascadia',
    gem: 'senet',
  },
  {
    id: 'martial-arts',
    name: 'Martial arts',
    common:
      'karate|kung fu|judo|taekwondo|boxing|wrestling|kickboxing|jiu-jitsu/jujutsu/jujitsu|MMA/mixed martial arts|tai chi|aikido|sumo|Muay Thai/Thai boxing',
    uncommon:
      'Kalaripayattu/Kalari|capoeira|Brazilian jiu-jitsu/BJJ|Krav Maga|Wing Chun|kendo|hapkido|sambo|silat/pencak silat|savate|kenpo/kempo|Jeet Kune Do|wushu|Shaolin kung fu|ninjutsu|iaido|kyudo|sanda/sanshou|arnis/eskrima/kali|gatka|kushti/pehlwani|silambam|Thang-Ta|tang soo do|Greco-Roman wrestling|systema|Lethwei',
    rare: 'bartitsu/baritsu|hung gar|vovinam|lathi khela|mardani khel|varma kalai|kuttu varisai|adimurai|musti yuddha|bokator|pradal serey|krabi krabong|kuk sool won|taekkyon|ssireum|glima|schwingen|catch wrestling|pankration|shuai jiao|baguazhang|xingyiquan|bajiquan|choy li fut|praying mantis kung fu/mantis|eagle claw|white crane|drunken boxing/zui quan|Shorinji Kempo|Shotokan|Kyokushin|Goju-ryu|Wado-ryu|aikijutsu|kobudo|jodo|kudo|hwa rang do|Okinawan karate|Bando|Kuntao|Inbuan wrestling|Mukna|Cheibi gatka|Yaw-Yan|Sikaran|Dumog|Kajukenbo|Combat sambo|Defendu|Bataireacht|Cornish wrestling|Yağlı güreş/oil wrestling|Bökh/Mongolian wrestling|Kurash|Zurkhaneh|Dambe|Laamb|Nguni stick fighting|Liuhebafa',
    gem: 'bartitsu',
  },
  {
    id: 'fabrics',
    name: 'Fabrics and materials for clothing',
    common:
      'cotton|silk|wool|denim|polyester|linen|leather|nylon|velvet|satin|khadi|jute|lycra/spandex/elastane|fleece|rayon/viscose',
    uncommon:
      'chiffon|georgette|crepe|cashmere|corduroy|tweed|flannel|muslin/mulmul|suede|lace|felt|organza|taffeta|canvas|jersey|gabardine|poplin|voile|acrylic|faux fur/fake fur|fur|merino|mohair|angora|alpaca|tulle|net|brocade|damask|calico|gingham|terry cloth/terry/towelling|velour|chenille|twill|pashmina|tussar/tussah/tussore|hemp|bamboo fabric/bamboo|microfibre/microfiber|neoprene|latex|rubber|PVC|mesh|khaki drill/drill|Banarasi silk',
    rare: 'madras|chambray|chintz|seersucker|lamé|sateen|oxford cloth/oxford|cambric|batiste|lawn|dupion/dupioni|ikat|Chanderi|shahtoosh|modal|Tencel/lyocell|ramie|cupro|acetate|Gore-Tex|Kevlar|oilcloth|moleskin|chino|duck canvas/duck|burlap/hessian|sackcloth|cheesecloth|gauze|crinoline|bouclé|vicuña|qiviut|camel hair|crepe de chine|charmeuse|habotai|shantung|pongee|organdy/organdie|dimity|percale|flannelette|velveteen|plush|faille|grosgrain|moiré|jacquard|Lurex|matka silk|eri silk|muga silk|Kanjeevaram silk|patola|Paithani|bandhani|mashru|himroo|pattu|leno|loden|melton|serge|worsted|baize|tartan|broadcloth|Ultrasuede|nubuck|sharkskin|Qiana',
    gem: 'madras',
  },
  {
    id: 'tools',
    name: 'Tools (hand and power tools)',
    common:
      'hammer|screwdriver|saw/hand saw|drill/power drill/electric drill|spanner/wrench|pliers|scissors|axe/ax|tape measure/measuring tape|shovel|spade|chisel|file|mallet|crowbar/pry bar|spirit level/level|sandpaper|paintbrush|rake|hoe|trowel|nail gun|knife',
    uncommon:
      'hacksaw|jigsaw|circular saw|chainsaw|angle grinder/grinder|sander|belt sander|orbital sander|router|plane/hand plane|lathe|clamp/C-clamp/G-clamp|vice/vise|Allen key/hex key|socket wrench/ratchet|torque wrench|pipe wrench|adjustable spanner/adjustable wrench|soldering iron|glue gun/hot glue gun|staple gun|heat gun|rivet gun/riveter|impact driver|jackhammer/pneumatic drill|wire stripper|wire cutters|bolt cutters|tin snips/snips|utility knife/Stanley knife/box cutter|awl|stud finder|multimeter|pickaxe/pick|sledgehammer|claw hammer|wheelbarrow|pruning shears/secateurs|shears/hedge shears|hedge trimmer|lawnmower|leaf blower|strimmer/string trimmer/weed eater|pitchfork|garden fork|sickle|scythe|hatchet|wedge|putty knife/scraper|caulking gun|paint roller|plumb bob/plumb line|pincers|tweezers|needle-nose pliers|pipe cutter|tile cutter',
    rare: 'spokeshave|bradawl|ball-peen hammer|monkey wrench|chalk line|locking pliers/Vise-Grip/mole grips|centre punch/center punch|nail set|countersink|tap and die|reamer|rasp|drawknife|adze|froe|coping saw|fretsaw|bandsaw|table saw|mitre saw/miter saw/chop saw|scroll saw|reciprocating saw/sabre saw|tenon saw|bow saw|power planer|laser level|try square/carpenter\'s square/square|marking gauge|bevel gauge/sliding bevel|scriber|feeler gauge|vernier caliper/calipers|micrometer|oscillating multi-tool/multi-tool|biscuit joiner|nail puller|cat\'s paw|grease gun|tyre lever/tire lever|wire brush|blowtorch|crimper|hole saw|Forstner bit|dremel/rotary tool|bench grinder|drill press|router table|block plane|jack plane|rebate plane|spoke wrench|chain wrench|crow\'s foot wrench|strap wrench|basin wrench|flaring tool|pipe bender|bolster chisel|cold chisel|gouge|mortise chisel|bush hammer|float|edger|post-hole digger|mattock|dibber|loppers|billhook|grafting knife|hori hori',
    gem: 'spokeshave',
  },
  {
    id: 'clothing',
    name: 'Clothing and accessories',
    common:
      'shirt|T-shirt/tee|trousers/pants|jeans|shorts|skirt|dress|jacket|coat|sweater/jumper/pullover|hoodie|socks|shoes|boots|sandals|hat|cap|scarf|gloves|tie/necktie|belt|saree/sari|kurta|salwar kameez/salwar suit|dhoti|lehenga/ghagra|underwear|vest|pyjamas/pajamas/pyjama|blouse|suit|watch|sunglasses|earrings|necklace|bracelet|ring|handbag|wallet|uniform',
    uncommon:
      'waistcoat|blazer|cardigan|tracksuit|leggings|tights|stockings|slippers|flip-flops/chappals|sneakers/trainers|high heels/heels|loafers|raincoat|overcoat|trench coat|poncho|cape|cloak|shawl|dupatta|sherwani|churidar|lungi|mundu|turban/pagri/pagdi|beanie|beret|bowler hat|fedora|top hat|sombrero|cowboy hat|bandana|headband|mittens|earmuffs|bow tie|cufflinks|brooch|anklet/payal|bangle|tiara|crown|apron|overalls/dungarees|jumpsuit|romper|bikini|swimsuit/swimming costume|swim trunks/trunks|bra|boxers|briefs|nightgown/nightie|dressing gown/bathrobe/robe|kimono|tunic|polo shirt|crop top|tank top/singlet|camisole|gown|tuxedo/dinner jacket|anarkali|choli|Nehru jacket|bandhgala|jutti/mojari|kurti|palazzo pants/palazzos|capris|culottes|sarong|kilt|parka|anorak|windbreaker/windcheater|puffer jacket|gilet/body warmer|sweatshirt|sweatpants/joggers/track pants|hijab|burqa|abaya|veil|kaftan/caftan|purse|glasses/spectacles|backpack',
    rare: 'cummerbund|niqab|dashiki|hanbok|cheongsam/qipao|ao dai|dirndl|lederhosen|toga|yukata|serape|balaclava|snood|cravat|ascot|sash|suspenders/braces|garter|corset|petticoat|slip|leg warmers|gaiters|spats|moccasins|espadrilles|clogs|wellingtons/wellies/gumboots/rain boots|galoshes|brogues|oxfords|stilettos|mules|pumps|deerstalker|Panama hat|trilby|fez|Gandhi cap/topi|pith helmet/sola topi|bonnet|visor|scrunchie|monocle|pocket square|handkerchief/hanky|umbrella|parasol|tie clip/tie pin|wristband/sweatband|armband|locket|pendant|choker|mangalsutra|maang tikka|nose ring/nath|toe ring/bichhiya|jhumka|kamarbandh|pheta|angarkha|bandi|phiran|mekhela chador|veshti|angavastram|pagoda hat|boater|stetson|newsboy cap/flat cap|bucket hat|chaps|plimsolls|Oxford bags|bolero|shrug|tabard|smock|sarafan|kebaya|barong tagalog|guayabera|lavalava|sporran|bolo tie|tallit|kippah/yarmulke|keffiyeh|ghutra|thobe|jellabiya|boubou|kanzu|zori|geta|tabi|obi',
    gem: 'cummerbund',
  },
  {
    id: 'jobs',
    name: 'Jobs and professions',
    common:
      'doctor|nurse|teacher|engineer|lawyer/advocate|police officer/policeman/policewoman/cop|firefighter/fireman|farmer|chef|cook|pilot|driver|dentist|accountant|scientist|artist|actor/actress|singer|musician|writer/author|journalist|plumber|electrician|carpenter|mechanic|soldier|shopkeeper|waiter/waitress|cashier|barber|hairdresser|postman/mail carrier/postal worker|baker|butcher|tailor|programmer/software engineer/software developer/coder|architect|pharmacist|vet/veterinarian|judge|photographer|banker|manager|clerk|secretary|receptionist|businessman/businesswoman|cleaner/janitor|security guard/watchman|astronaut|professor/lecturer',
    uncommon:
      'surgeon|paramedic|optician/optometrist|physiotherapist/physical therapist|psychologist|psychiatrist|midwife|librarian|translator|interpreter|editor|designer|graphic designer|fashion designer|dancer|painter|sculptor|potter|blacksmith|goldsmith|jeweller/jeweler|florist|gardener|builder|bricklayer|welder|roofer|decorator/painter and decorator|locksmith|glazier|cobbler/shoemaker|fisherman/fisher|sailor|captain|flight attendant/air hostess/steward/stewardess|taxi driver/cab driver|bus driver|truck driver/lorry driver|delivery driver/courier|train driver/engine driver/loco pilot|conductor|ticket collector/TTE|travel agent|tour guide|estate agent/real estate agent/realtor|stockbroker|auditor|economist|consultant|salesperson/salesman/saleswoman|bartender/barman|barista|butler|maid|housekeeper|nanny|babysitter|priest|pastor|imam|rabbi|monk|nun|politician|diplomat|ambassador|civil servant|detective|spy|private investigator|lifeguard|coach|referee|umpire|athlete|footballer|cricketer|jockey|zookeeper|shepherd|beekeeper/apiarist|miner|lumberjack/logger|park ranger/ranger|geologist|biologist|chemist|physicist|astronomer|mathematician|statistician|archaeologist|historian|botanist|zoologist|meteorologist/weather forecaster|data scientist|technician|entrepreneur|model|DJ/disc jockey|reporter|newsreader/news anchor|composer|director/film director|producer|animator|cartoonist|illustrator|comedian|magician|clown|poet|novelist|social worker|counsellor/counselor|principal/headteacher/headmaster/headmistress|tutor|researcher|inventor|beautician|make-up artist|personal trainer/fitness instructor|yoga instructor/yoga teacher|driving instructor|interior designer|air traffic controller|surveyor|solicitor|barrister|dietitian/nutritionist|carer/caregiver|tattoo artist|chauffeur|porter|rickshaw driver/auto driver',
    rare: 'chimney sweep|cooper|wheelwright|thatcher|farrier|chandler|cartographer|actuary|notary|paralegal|bailiff|magistrate|coroner|undertaker/funeral director/mortician|embalmer|gravedigger|auctioneer|appraiser|pawnbroker|bookkeeper|bank teller/teller|typist|stenographer|telephone operator/telephonist|concierge|bellboy/bellhop|doorman|valet|milkman|paperboy/newspaper boy|refuse collector/garbage collector/binman/dustman|street sweeper|exterminator/pest controller|window cleaner|prison officer/jailer/prison warden|coastguard|navigator|deckhand|diver|machinist|crane operator|stonemason/mason|glassblower|manicurist/nail technician|masseur/massage therapist|urban planner/town planner|archivist|curator|sommelier|chocolatier|caterer|fishmonger|greengrocer|grocer|dhobi/washerman|tanner|weaver|saddler|radiographer|radiologist|anaesthetist/anesthesiologist|cardiologist|dermatologist|neurologist|paediatrician/pediatrician|gynaecologist/gynecologist|orthodontist|chiropractor|dental hygienist|playwright|screenwriter|camera operator/cameraman|acrobat|juggler|stunt performer/stuntman|influencer|blogger|philosopher|anthropologist|pandit|lineman|forester|rancher|shearer|ferryman|lighthouse keeper|town crier|puppeteer|ventriloquist|luthier|piano tuner|taxidermist|horologist/watchmaker|bookbinder|calligrapher|cryptographer|ethical hacker|sound engineer|lyricist|choreographer|stage manager|usher|croupier|bouncer|mahout|snake charmer|tea taster|perfumer|food critic|crossword compiler|sign language interpreter|court reporter|court jester/jester|ghostwriter|proofreader',
    gem: 'chimney sweep',
  },
  {
    id: 'weather',
    name: 'Weather words',
    common:
      'rain/rainy/rainfall|snow/snowy/snowfall|sunshine/sun/sunny|wind/windy|cloud/cloudy|storm/stormy|thunder|lightning|hail|fog/foggy|drizzle|rainbow|hurricane|tornado/twister|monsoon|flood|drought|heatwave|frost/frosty|mist/misty|cyclone|thunderstorm|blizzard|breeze/breezy|humidity/humid',
    uncommon:
      'sleet|gale|typhoon|smog|haze/hazy|dew|ice/icy|overcast|downpour|shower|cloudburst|hailstorm|snowstorm|sandstorm|dust storm|whirlwind|gust/gusty|squall|flurry|freezing rain|black ice|cold snap|cold wave|El Niño|La Niña|jet stream|cold front|warm front|anticyclone/high pressure|depression/low pressure|waterspout|dust devil|muggy|tempest|deluge|slush|snowdrift|whiteout|ice storm|wind chill|forecast|temperature|precipitation|drizzly|chilly|scorching|sweltering|balmy|torrential rain',
    rare: 'petrichor|hoarfrost|rime|graupel|virga|sundog/sun dog|aurora/northern lights|haboob|derecho|chinook|mistral|sirocco|föhn/foehn|bora|loo|trade winds|doldrums|polar vortex|bomb cyclone|nor\'easter|zephyr|mizzle|freezing fog|sunshower|ball lightning|sheet lightning|cumulus|cumulonimbus|stratus|cirrus|nimbostratus|altostratus|altocumulus|cirrostratus|cirrocumulus|stratocumulus|mammatus|lenticular cloud|moonbow|fogbow|Indian summer|pea souper|dry spell|microburst|supercell|mesocyclone|wall cloud|shelf cloud|funnel cloud|storm surge|graupel shower|diamond dust|ice pellets|thundersnow|heat burst|kal baisakhi/nor\'wester|western disturbance|mango showers|katabatic wind|haar|sea fret|willy-willy|harmattan|khamsin|simoom|Santa Ana winds|frazil|brickfielder|black blizzard|dog days|snow squall|hail shaft|heat haze|mackerel sky|sun halo/halo',
    gem: 'petrichor',
  },
  {
    id: 'office',
    name: 'Things in a classroom or office',
    common:
      'pen|pencil|eraser/rubber|ruler|notebook|book|desk|chair|whiteboard|blackboard/chalkboard|chalk|marker|stapler|scissors|glue|paper|computer|laptop|printer|calculator|sharpener/pencil sharpener|file|folder|clock|calendar|telephone/phone|projector|highlighter|paper clip|sticky tape/tape/Sellotape/Scotch tape|map|globe|duster/board eraser|bin/dustbin/wastebasket/trash can|lamp/desk lamp|keyboard|mouse|monitor/screen|notice board/bulletin board/pinboard/corkboard|sticky note/Post-it|envelope|stamp|ink|pencil case/pencil box|compass|protractor|set square|school bag/bag',
    uncommon:
      'hole punch/paper punch/puncher|drawing pin/thumbtack/pushpin|rubber band/elastic band|ring binder/binder|clipboard|filing cabinet|shredder|photocopier/copier/Xerox machine|scanner|fax machine|correction fluid/whiteout/Tipp-Ex|correction tape|staple remover|staples|bookshelf/bookcase|cupboard|locker|water cooler|coffee machine|fan|air conditioner/AC|timetable|attendance register/register|report card|textbook|exercise book|dictionary|atlas|crayon|paint|paintbrush|easel|coloured pencils/colored pencils/colour pencils|fountain pen|ballpoint pen/biro|abacus|chart paper|flash cards|school bell/bell|lectern/podium|pointer|stamp pad/ink pad|rubber stamp|laminator|paper cutter/guillotine|binder clip/bulldog clip|USB stick/flash drive/pen drive|headphones/headset|webcam|extension cord/extension lead|charger|mouse pad/mousepad|notepad/memo pad|diary/planner|tablet|microscope|test tube|beaker|Bunsen burner|magnifying glass|stopwatch|metre stick/meter stick/yardstick|bench|stool|whiteboard marker/dry-erase marker|felt-tip pen|geometry box|lunchbox/tiffin box',
    rare: 'paperweight|inkwell|blotting paper|slate|letter opener|label maker|in-tray|Rolodex|typewriter|cubicle|coat rack/coat stand|ink cartridge/toner|index cards|ID card/badge|lanyard|first aid kit|fire extinguisher|smart board/interactive whiteboard|periodic table|dividers|stencil|desk organiser/desk organizer|pen holder/pen stand|whiteboard eraser|water bottle|name plate|guest book|visiting card/business card|franking machine|postage scale|paper tray|bookend|globe stand|French curve|T-square|drawing board|graph paper|tracing paper|carbon paper|ruled paper|blackboard ruler|teacher\'s desk|chalk holder|pointer stick|swivel chair|footrest|hole reinforcements|treasury tag|pencil grip|glue stick|sand timer/hourglass|potted plant|time clock/punch clock|biometric scanner|projector screen|document camera/visualiser|overhead projector|skeleton model|anatomy chart|number line|word wall|reading corner|sandpit|whistle',
    gem: 'paperweight',
  },
  {
    id: 'hobbies',
    name: 'Hobbies',
    common:
      'reading|painting|drawing|cooking|baking|gardening|singing|dancing|photography|gaming/video games|travelling/traveling/travel|swimming|cycling/biking|fishing|knitting|writing|hiking|stamp collecting|sewing|chess|yoga|running/jogging|camping|watching movies/movies|listening to music/music',
    uncommon:
      'crochet|embroidery|pottery|woodworking|scrapbooking|origami|calligraphy|journaling|birdwatching/birding|stargazing/astronomy|coin collecting/numismatics|rock climbing|bouldering|surfing|skateboarding|skiing|horse riding|sculpting|model building|jigsaw puzzles/puzzles|crosswords|sudoku|blogging|vlogging|podcasting|coding/programming|bonsai|beekeeping|metal detecting|kite flying|quilting|cross-stitch|macramé|candle making|soap making|jewellery making/jewelry making|magic tricks/magic|juggling|karaoke|language learning|volunteering|meditation|martial arts|archery|bowling|scuba diving/diving|snorkelling/snorkeling|sailing|kayaking|canoeing|board games|cosplay|DIY|flower arranging|rangoli|mehndi/henna art|trekking|backpacking|playing guitar|playing piano|sketching|doodling|colouring/coloring|poetry|acting/amateur dramatics/theatre|Lego|skating/roller skating/ice skating|fitness/working out|collecting',
    rare: 'geocaching|trainspotting|plane spotting|foraging/mushroom foraging|fossil hunting|LARP/larping|antiquing|upcycling|homebrewing/home brewing|wine tasting|mixology|ikebana|kolam|aquascaping|fishkeeping|filmmaking|video editing|digital art|animation|leathercraft/leatherworking|woodcarving|whittling|glassblowing|stained glass|weaving|tie-dye|quilling|decoupage|model railway/model trains|drone flying|ham radio/amateur radio|unicycling|yo-yo|parkour|speedcubing/Rubik\'s cube|genealogy/family history|pen pals|hula hooping|skipping/jump rope|paragliding|skydiving|mountaineering|cake decorating|kirigami|ventriloquism|beatboxing|DJing|music production|record collecting|autograph collecting|needlepoint|tatting|lacemaking|bird feeding|metalworking|blacksmithing|bookbinding|letter writing|astrophotography|cloud spotting|urban exploring|bread making|fermenting|composting|terrariums|mosaic making|shell collecting|rock collecting/rock hounding|butterfly watching|storm chasing|sand art|lantern making|kite making|puppetry|tabletop role-playing/Dungeons and Dragons|miniature painting|diorama making|bullet journaling|book club|amigurumi|marble collecting|postcrossing|whale watching|stone stacking|carrom|cryptic crosswords',
    gem: 'geocaching',
  },
];
