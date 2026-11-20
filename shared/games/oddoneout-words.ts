/**
 * Odd One Out word bank: categories with family-friendly secret words.
 * Words inside a category should be distinct enough that a decoy word is plausibly "the same kind of thing".
 */
export interface WordCategory {
  name: string;
  words: string[];
}

export const CATEGORIES: WordCategory[] = [
  {
    name: 'Food',
    words: ['Pizza', 'Pancake', 'Sandwich', 'Spaghetti', 'Burrito', 'Omelette', 'Sushi', 'Lasagna', 'Dumpling', 'Popcorn', 'Waffle', 'Pretzel', 'Taco', 'Noodles', 'Curry', 'Salad', 'Soup', 'Muffin'],
  },
  {
    name: 'Animals',
    words: ['Giraffe', 'Penguin', 'Elephant', 'Kangaroo', 'Octopus', 'Hedgehog', 'Zebra', 'Owl', 'Dolphin', 'Squirrel', 'Camel', 'Flamingo', 'Turtle', 'Rabbit', 'Wolf', 'Koala', 'Parrot', 'Crocodile'],
  },
  {
    name: 'Places in town',
    words: ['Library', 'Hospital', 'Airport', 'Museum', 'Bakery', 'Stadium', 'Cinema', 'Zoo', 'Castle', 'Lighthouse', 'Farm', 'Factory', 'Hotel', 'Harbour', 'Playground', 'Supermarket', 'Fire station', 'Post office'],
  },
  {
    name: 'Jobs',
    words: ['Firefighter', 'Dentist', 'Pilot', 'Chef', 'Farmer', 'Teacher', 'Plumber', 'Astronaut', 'Photographer', 'Lifeguard', 'Mechanic', 'Librarian', 'Detective', 'Gardener', 'Baker', 'Nurse', 'Magician', 'Zookeeper'],
  },
  {
    name: 'Sports',
    words: ['Tennis', 'Soccer', 'Basketball', 'Swimming', 'Skiing', 'Golf', 'Boxing', 'Volleyball', 'Surfing', 'Cycling', 'Bowling', 'Archery', 'Hockey', 'Baseball', 'Fencing', 'Rowing', 'Karate', 'Gymnastics'],
  },
  {
    name: 'Household items',
    words: ['Toaster', 'Vacuum cleaner', 'Pillow', 'Lamp', 'Mirror', 'Curtain', 'Broom', 'Clock', 'Sofa', 'Bucket', 'Ladder', 'Blanket', 'Doormat', 'Bookshelf', 'Candle', 'Remote control', 'Bathtub', 'Umbrella'],
  },
  {
    name: 'Movie genres',
    words: ['Comedy', 'Horror', 'Western', 'Musical', 'Romance', 'Documentary', 'Cartoon', 'Thriller', 'Mystery', 'Science fiction', 'Superhero', 'Adventure', 'Heist', 'Disaster', 'Spy', 'Pirate', 'Zombie', 'Martial arts'],
  },
  {
    name: 'Holidays & celebrations',
    words: ['Birthday', 'Wedding', 'Halloween', 'New Year', 'Graduation', 'Anniversary', 'Valentine', 'Carnival', 'Baby shower', 'Thanksgiving', 'Christmas', 'Easter', 'Retirement', 'Sleepover', 'Family reunion', 'Parade', 'Festival', 'Prom'],
  },
  {
    name: 'Transport',
    words: ['Bicycle', 'Helicopter', 'Submarine', 'Tractor', 'Canoe', 'Tram', 'Scooter', 'Hot-air balloon', 'Ambulance', 'Train', 'Ferry', 'Rocket', 'Motorbike', 'Taxi', 'Sailboat', 'Bus', 'Cable car', 'Gondola'],
  },
  {
    name: 'Nature',
    words: ['Volcano', 'Waterfall', 'Desert', 'Glacier', 'Rainforest', 'Canyon', 'Island', 'Cave', 'Meadow', 'Swamp', 'River', 'Mountain', 'Coral reef', 'Geyser', 'Lagoon', 'Cliff', 'Valley', 'Forest'],
  },
  {
    name: 'Musical instruments',
    words: ['Guitar', 'Piano', 'Violin', 'Drums', 'Trumpet', 'Flute', 'Harp', 'Saxophone', 'Accordion', 'Cello', 'Banjo', 'Ukulele', 'Harmonica', 'Xylophone', 'Tuba', 'Bagpipes', 'Clarinet', 'Tambourine'],
  },
  {
    name: 'School',
    words: ['Homework', 'Backpack', 'Pencil', 'Eraser', 'Chalkboard', 'Recess', 'Ruler', 'Calculator', 'Exam', 'Lunchbox', 'Principal', 'Locker', 'Glue', 'Notebook', 'Scissors', 'Globe', 'Field trip', 'Report card'],
  },
  {
    name: 'At the beach',
    words: ['Sandcastle', 'Seashell', 'Sunscreen', 'Wave', 'Towel', 'Crab', 'Sunglasses', 'Surfboard', 'Seagull', 'Starfish', 'Flip-flops', 'Beach ball', 'Pier', 'Palm tree', 'Ice cream', 'Jellyfish', 'Snorkel', 'Parasol'],
  },
  {
    name: 'Kitchen',
    words: ['Fridge', 'Oven', 'Spatula', 'Kettle', 'Blender', 'Whisk', 'Frying pan', 'Microwave', 'Cutting board', 'Colander', 'Rolling pin', 'Teapot', 'Grater', 'Ladle', 'Apron', 'Dishwasher', 'Oven mitt', 'Peeler'],
  },
  {
    name: 'Clothing',
    words: ['Scarf', 'Jacket', 'Sneakers', 'Pajamas', 'Raincoat', 'Mittens', 'Hoodie', 'Tie', 'Sweater', 'Boots', 'Swimsuit', 'Shorts', 'Belt', 'Socks', 'Hat', 'Dress', 'Jeans', 'Overalls'],
  },
  {
    name: 'Hobbies',
    words: ['Knitting', 'Gardening', 'Fishing', 'Photography', 'Baking', 'Chess', 'Camping', 'Pottery', 'Juggling', 'Birdwatching', 'Origami', 'Hiking', 'Dancing', 'Karaoke', 'Stamp collecting', 'Woodworking', 'Video games', 'Kite flying'],
  },
  {
    name: 'Weather',
    words: ['Thunderstorm', 'Rainbow', 'Fog', 'Hail', 'Tornado', 'Blizzard', 'Drizzle', 'Heatwave', 'Snowflake', 'Lightning', 'Hurricane', 'Breeze', 'Frost', 'Sunshine', 'Puddle', 'Cloud', 'Sleet', 'Monsoon'],
  },
  {
    name: 'Body parts',
    words: ['Elbow', 'Knee', 'Eyebrow', 'Shoulder', 'Ankle', 'Thumb', 'Nose', 'Tongue', 'Ear', 'Chin', 'Belly button', 'Wrist', 'Forehead', 'Heel', 'Knuckle', 'Toe', 'Neck', 'Cheek'],
  },
  {
    name: 'Toys',
    words: ['Teddy bear', 'Marbles', 'Building blocks', 'Rubber duck', 'Doll', 'Spinning top', 'Toy train', 'Rocking horse', 'Water pistol', 'Jump rope', 'Puppet', 'Board game', 'Bouncy ball', 'Toy robot', 'Kaleidoscope', 'Jack-in-the-box', 'Yo-yo', 'Dollhouse'],
  },
  {
    name: 'Fantasy',
    words: ['Dragon', 'Unicorn', 'Wizard', 'Mermaid', 'Troll', 'Fairy', 'Giant', 'Vampire', 'Phoenix', 'Goblin', 'Elf', 'Ghost', 'Werewolf', 'Treasure map', 'Magic wand', 'Potion', 'Knight', 'Centaur'],
  },
  {
    name: 'Fruits & vegetables',
    words: ['Banana', 'Pineapple', 'Carrot', 'Watermelon', 'Broccoli', 'Strawberry', 'Potato', 'Coconut', 'Cucumber', 'Mango', 'Pumpkin', 'Cherry', 'Onion', 'Avocado', 'Lemon', 'Mushroom', 'Grapes', 'Corn'],
  },
];
