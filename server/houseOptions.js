// Preset list the admin picks from when setting up a new household.
// Each feature suggests chores, with effort (points) and how often they're done; `countable` features (like bathrooms) can be picked more than once.

const FEATURES = [
  {
    key: "kitchen",
    label: "Kitchen",
    icon: "🍳",
    chores: [
      { name: "Wash dishes", points: 2, frequency: "daily" },
      { name: "Wipe kitchen counters", points: 1, frequency: "daily" },
      { name: "Clean the fridge", points: 3, frequency: "monthly" },
      { name: "Mop kitchen floor", points: 2, frequency: "weekly" },
    ],
  },
  {
    key: "bathroom",
    label: "Bathroom",
    icon: "🛁",
    countable: true,
    chores: [
      { name: "Clean bathroom", points: 3, frequency: "weekly" },
      { name: "Restock toilet paper", points: 1, frequency: "weekly" },
    ],
  },
  {
    key: "living",
    label: "Living room",
    icon: "🛋️",
    chores: [
      { name: "Vacuum living room", points: 2, frequency: "weekly" },
      { name: "Dust living room", points: 1, frequency: "biweekly" },
    ],
  },
  {
    key: "laundry",
    label: "Laundry room",
    icon: "🧺",
    chores: [
      { name: "Shared laundry (towels, linens)", points: 2, frequency: "weekly" },
      { name: "Clean lint trap and washer", points: 1, frequency: "monthly" },
    ],
  },
  {
    key: "trash",
    label: "Trash & recycling",
    icon: "🗑️",
    chores: [
      { name: "Take out trash", points: 1, frequency: "weekly" },
      { name: "Take out recycling", points: 1, frequency: "weekly" },
    ],
  },
  {
    key: "yard",
    label: "Yard",
    icon: "🌳",
    chores: [
      { name: "Mow the lawn", points: 3, frequency: "weekly" },
      { name: "Rake leaves / weed", points: 3, frequency: "biweekly" },
    ],
  },
  {
    key: "garden",
    label: "Plants & garden",
    icon: "🪴",
    chores: [{ name: "Water plants", points: 1, frequency: "weekly" }],
  },
  {
    key: "pets",
    label: "Pets",
    icon: "🐾",
    chores: [
      { name: "Feed pets", points: 1, frequency: "daily" },
      { name: "Walk the dog", points: 2, frequency: "daily" },
      { name: "Clean litter box / cage", points: 2, frequency: "weekly" },
    ],
  },
  {
    key: "garage",
    label: "Garage",
    icon: "🚗",
    chores: [{ name: "Sweep the garage", points: 2, frequency: "monthly" }],
  },
  {
    key: "groceries",
    label: "Shared groceries",
    icon: "🛒",
    chores: [{ name: "Grocery run", points: 2, frequency: "weekly" }],
  },
];

module.exports = { FEATURES };
