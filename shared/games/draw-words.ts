/**
 * Word lists for Draw & Guess, written for this project: everyday, drawable, family-friendly.
 * Lowercase ASCII letters with single spaces / hyphens only (checked by scripts/test-draw.ts).
 */

const list = (s: string): string[] =>
  s
    .split(',')
    .map((w) => w.trim().replace(/\s+/g, ' '))
    .filter(Boolean);

export const EASY_WORDS: string[] = list(`
  apple, banana, cherry, grapes, lemon, carrot, pear, strawberry, watermelon, pumpkin,
  cat, dog, fish, bird, duck, frog, pig, cow, horse, sheep,
  mouse, rabbit, bear, lion, snake, spider, bee, ant, owl, turtle,
  whale, shark, crab, worm, snail, octopus, elephant, giraffe, monkey, penguin,
  house, tree, sun, moon, star, cloud, rain, snow, rainbow, flower,
  leaf, mountain, river, island, volcano, beach, wave, fire, grass, mushroom,
  car, boat, bus, train, plane, rocket, bike, truck, tractor, helicopter,
  ball, hat, shoe, sock, shirt, dress, glove, scarf, crown, ring,
  cup, spoon, fork, knife, plate, bowl, bottle, teapot, pan, oven,
  chair, table, bed, door, window, lamp, sofa, clock, mirror, stairs,
  key, book, pencil, phone, camera, computer, television, radio, letter, envelope,
  cake, egg, bread, cheese, pizza, cookie, candy, ice cream, sandwich, hot dog,
  heart, smile, eye, nose, ear, hand, foot, tooth, bone, hair,
  kite, drum, guitar, bell, box, bag, balloon, gift, candle, flag,
  tent, bridge, ladder, fence, castle, tower, lighthouse, windmill, igloo, snowman,
  umbrella, glasses, button, scissors, hammer, bucket, broom, toothbrush, comb, basket
`);

export const MEDIUM_WORDS: string[] = list(`
  sandcastle, scarecrow, treasure chest, pirate ship, mermaid, dragon, unicorn, wizard, robot, ghost,
  vampire, skeleton, alien, astronaut, superhero, princess, knight, ninja, cowboy, clown,
  fire truck, ambulance, police car, submarine, hot-air balloon, parachute, skateboard, roller skates, sailboat, canoe,
  traffic light, street lamp, mailbox, fire hydrant, bus stop, zebra crossing, parking lot, gas station, playground, tunnel,
  swing, slide, seesaw, trampoline, sandbox, carousel, ferris wheel, roller coaster, circus tent, bowling,
  basketball, football, tennis, golf, baseball bat, hockey stick, boxing gloves, surfboard, fishing rod, medal,
  spaghetti, pancake, waffle, hamburger, french fries, popcorn, lollipop, donut, cupcake, birthday cake,
  milkshake, sushi, taco, pretzel, cereal, honey, toast, fried egg, soup, picnic,
  peacock, flamingo, kangaroo, crocodile, hedgehog, squirrel, caterpillar, butterfly, ladybug, jellyfish,
  starfish, seahorse, dinosaur, camel, zebra, koala, panda, raccoon, bat, parrot,
  cactus, palm tree, sunflower, bouquet, acorn, pinecone, campfire, waterfall, cave, desert,
  backpack, suitcase, wallet, necklace, bracelet, earring, wristwatch, sunglasses, high heels, slippers,
  toothpaste, shower, bathtub, sink, toilet paper, pillow, blanket, alarm clock, wardrobe, doormat,
  microwave, fridge, kettle, toaster, blender, frying pan, rolling pin, whisk, teacup, lunchbox,
  headphones, microphone, keyboard, laptop, video game, remote control, light bulb, battery, magnet, calculator,
  violin, piano, trumpet, saxophone, harp, xylophone, accordion, banjo, flute, tambourine
`);

export const HARD_WORDS: string[] = list(`
  sleepwalking, daydream, homesick, sunburn, hiccups, sneeze, yawn, tickle, shadow, echo,
  gravity, rush hour, time travel, jet lag, deadline, brainstorm, teamwork, surprise party, sleepover, heatwave,
  spring cleaning, garage sale, road trip, traffic jam, pillow fight, snowball fight, tug of war, hide and seek, musical chairs, leapfrog,
  treasure map, message in a bottle, shooting star, solar eclipse, northern lights, full moon, tornado, earthquake, thunderstorm, avalanche,
  quicksand, iceberg, glacier, coral reef, sand dune, hot spring, geyser, canyon, oasis, swamp,
  haunted house, moving day, first day of school, graduation, wedding cake, family photo, selfie, vending machine, escalator, elevator,
  revolving door, conveyor belt, hamster wheel, bubble bath, water balloon, paper airplane, origami, house of cards, jigsaw puzzle, domino effect,
  tightrope, juggling, magic trick, puppet show, fortune teller, lifeguard, firefighter, beekeeper, lumberjack, zookeeper,
  chain reaction, snowflake, fingerprint, lightning, compass, hourglass, telescope, microscope, blueprint, x-ray,
  time machine, sleeping bag, safety pin, rubber duck, dream catcher, piggy bank, wishing well, cuckoo clock, sore throat, brain freeze
`);
