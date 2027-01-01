export type SeedCategory = {
  name: string;
  slug: string;
  sortOrder: number;
};

export type SeedOption = {
  name: string;
  priceDeltaCents: number;
  isDefault?: boolean;
  isAvailable?: boolean;
};

export type SeedModifierGroup = {
  key: string;
  name: string;
  description: string;
  minSelect: number;
  maxSelect: number;
  options: SeedOption[];
};

export type SeedVendor = {
  key: string;
  slug: string;
  name: string;
  description: string;
  businessType: string;
  area: string;
  opensAt: string;
  closesAt: string;
  prepMinutes: number;
  offersDelivery: boolean;
  deliveryFeeCents: number;
  featured?: boolean;
  modifierGroups: SeedModifierGroup[];
};

export type SeedProduct = {
  key: string;
  vendorKey: string;
  categorySlug: string;
  name: string;
  description: string;
  basePriceCents: number;
  promoPriceCents?: number;
  prepMinutes: number;
  isAvailable?: boolean;
  stockQuantity?: number;
  featured?: boolean;
  portionInfo?: string;
  ingredients: string[];
  allergens?: string[];
  dietary?: string[];
  modifierGroupKeys: string[];
};

// Prices and price deltas are integer ZAR cents, as required by the schema.
export const seedCategories: SeedCategory[] = [
  { name: "Kota", slug: "kota", sortOrder: 10 },
  { name: "Burgers", slug: "burgers", sortOrder: 20 },
  { name: "Chicken Meals", slug: "chicken-meals", sortOrder: 30 },
  { name: "Pap and Meat", slug: "pap-and-meat", sortOrder: 40 },
  { name: "Chips", slug: "chips", sortOrder: 50 },
  { name: "Pizza", slug: "pizza", sortOrder: 60 },
  { name: "Wraps", slug: "wraps", sortOrder: 70 },
  { name: "Scones", slug: "scones", sortOrder: 80 },
  { name: "Breakfast Meals", slug: "breakfast-meals", sortOrder: 90 },
  { name: "Cold Drinks", slug: "cold-drinks", sortOrder: 100 },
];

export const seedVendors: SeedVendor[] = [
  {
    key: "macfarlane-kota",
    slug: "macfarlane-kota-co",
    name: "Macfarlane Kota Co.",
    description: "Quarter loaves, golden chips and cold drinks for students around UNIVEN.",
    businessType: "Kota and fast food",
    area: "Macfarlane, near UNIVEN main campus",
    opensAt: "08:00",
    closesAt: "20:00",
    prepMinutes: 15,
    offersDelivery: true,
    deliveryFeeCents: 1500,
    featured: true,
    modifierGroups: [
      {
        key: "kota-size",
        name: "Kota size",
        description: "Choose the loaf size for your kota.",
        minSelect: 1,
        maxSelect: 1,
        options: [
          { name: "Regular", priceDeltaCents: 0, isDefault: true },
          { name: "Large", priceDeltaCents: 1000 },
          { name: "Extra large", priceDeltaCents: 1800 },
        ],
      },
      {
        key: "kota-extras",
        name: "Kota extras",
        description: "Add extra filling, cheese, egg or atchar.",
        minSelect: 0,
        maxSelect: 4,
        options: [
          { name: "Extra polony", priceDeltaCents: 800 },
          { name: "Extra cheddar", priceDeltaCents: 600 },
          { name: "Fried egg", priceDeltaCents: 700 },
          { name: "Spicy atchar", priceDeltaCents: 400 },
        ],
      },
      {
        key: "drink-addons",
        name: "Drink add-ons",
        description: "Add a cold drink to your meal.",
        minSelect: 0,
        maxSelect: 1,
        options: [
          { name: "Coke 330ml", priceDeltaCents: 1200 },
          { name: "Orange 330ml", priceDeltaCents: 1200 },
          { name: "Water 500ml", priceDeltaCents: 800 },
        ],
      },
    ],
  },
  {
    key: "varsity-grill",
    slug: "varsity-grill-hatfield",
    name: "Varsity Grill Hatfield",
    description: "Flame-grilled burgers, chicken meals and chips in the heart of Hatfield.",
    businessType: "Burgers and grilled chicken",
    area: "Hatfield, Pretoria",
    opensAt: "10:00",
    closesAt: "21:00",
    prepMinutes: 20,
    offersDelivery: true,
    deliveryFeeCents: 2000,
    featured: true,
    modifierGroups: [
      {
        key: "burger-size",
        name: "Burger size",
        description: "Choose the number of beef patties.",
        minSelect: 1,
        maxSelect: 1,
        options: [
          { name: "Single", priceDeltaCents: 0, isDefault: true },
          { name: "Double", priceDeltaCents: 1800 },
          { name: "Triple", priceDeltaCents: 3200 },
        ],
      },
      {
        key: "burger-toppings",
        name: "Burger toppings and extras",
        description: "Customise your burger with extra fillings.",
        minSelect: 0,
        maxSelect: 5,
        options: [
          { name: "Extra beef patty", priceDeltaCents: 1800 },
          { name: "Cheddar", priceDeltaCents: 600 },
          { name: "Bacon", priceDeltaCents: 900 },
          { name: "Fried egg", priceDeltaCents: 700 },
          { name: "Jalapeños", priceDeltaCents: 400 },
        ],
      },
      {
        key: "grill-sauces",
        name: "Grill sauces",
        description: "Choose your favourite grill sauce.",
        minSelect: 0,
        maxSelect: 2,
        options: [
          { name: "BBQ", priceDeltaCents: 0 },
          { name: "Peri-peri", priceDeltaCents: 0 },
          { name: "Garlic", priceDeltaCents: 0 },
          { name: "Spicy atchar", priceDeltaCents: 300 },
        ],
      },
    ],
  },
  {
    key: "univen-pap",
    slug: "univen-pap-and-pot",
    name: "UNIVEN Pap & Pot",
    description: "Home-style pap, slow-cooked meat and traditional sides near campus.",
    businessType: "Traditional South African kitchen",
    area: "Arcadia, near UNIVEN",
    opensAt: "09:00",
    closesAt: "18:00",
    prepMinutes: 25,
    offersDelivery: false,
    deliveryFeeCents: 0,
    featured: true,
    modifierGroups: [
      {
        key: "pap-portion",
        name: "Pap portion",
        description: "Choose how much pap to serve.",
        minSelect: 1,
        maxSelect: 1,
        options: [
          { name: "Small", priceDeltaCents: -500 },
          { name: "Regular", priceDeltaCents: 0, isDefault: true },
          { name: "Large", priceDeltaCents: 1200 },
        ],
      },
      {
        key: "protein-choice",
        name: "Protein choice",
        description: "Choose the main protein for a build-your-own plate.",
        minSelect: 1,
        maxSelect: 1,
        options: [
          { name: "Beef stew", priceDeltaCents: 0, isDefault: true },
          { name: "Chicken stew", priceDeltaCents: 0 },
          { name: "Russian sausage", priceDeltaCents: 500 },
          { name: "Mogodu", priceDeltaCents: 1000 },
        ],
      },
      {
        key: "traditional-sides",
        name: "Sides and extra meat",
        description: "Add a traditional side or extra protein.",
        minSelect: 0,
        maxSelect: 3,
        options: [
          { name: "Chakalaka", priceDeltaCents: 0 },
          { name: "Morogo", priceDeltaCents: 500 },
          { name: "Coleslaw", priceDeltaCents: 500 },
          { name: "Extra beef stew", priceDeltaCents: 1200 },
          { name: "Extra chicken", priceDeltaCents: 1000 },
        ],
      },
    ],
  },
  {
    key: "campus-slice",
    slug: "campus-slice-lynnwood",
    name: "Campus Slice Lynnwood",
    description: "Freshly baked pizzas and sharing packs for lectures and late study sessions.",
    businessType: "Pizza and sharing plates",
    area: "Lynnwood, Pretoria",
    opensAt: "11:00",
    closesAt: "22:00",
    prepMinutes: 25,
    offersDelivery: true,
    deliveryFeeCents: 2500,
    modifierGroups: [
      {
        key: "pizza-size",
        name: "Pizza size",
        description: "Choose the pizza diameter.",
        minSelect: 1,
        maxSelect: 1,
        options: [
          { name: "Regular 25cm", priceDeltaCents: 0, isDefault: true },
          { name: "Large 30cm", priceDeltaCents: 2200 },
          { name: "Extra large 35cm", priceDeltaCents: 3500 },
        ],
      },
      {
        key: "pizza-toppings",
        name: "Pizza toppings",
        description: "Add extra toppings to your pizza.",
        minSelect: 0,
        maxSelect: 6,
        options: [
          { name: "Extra mozzarella", priceDeltaCents: 700 },
          { name: "Pepperoni", priceDeltaCents: 1200 },
          { name: "Mushrooms", priceDeltaCents: 500 },
          { name: "Onions", priceDeltaCents: 300 },
          { name: "Black olives", priceDeltaCents: 500 },
          { name: "Jalapeños", priceDeltaCents: 400 },
        ],
      },
      {
        key: "pizza-sauces",
        name: "Pizza sauce",
        description: "Choose the base sauce for your pizza.",
        minSelect: 0,
        maxSelect: 1,
        options: [
          { name: "Tomato base", priceDeltaCents: 0 },
          { name: "Garlic butter", priceDeltaCents: 300 },
          { name: "Peri-peri", priceDeltaCents: 0 },
        ],
      },
    ],
  },
  {
    key: "sunrise-eats",
    slug: "sunrise-student-eats",
    name: "Sunrise Student Eats",
    description: "Breakfast rolls, scones, wraps and morning drinks near UNIVEN.",
    businessType: "Breakfast, wraps and scones",
    area: "Sunnyside, near UNIVEN",
    opensAt: "06:30",
    closesAt: "15:00",
    prepMinutes: 12,
    offersDelivery: true,
    deliveryFeeCents: 1000,
    featured: true,
    modifierGroups: [
      {
        key: "wrap-filling",
        name: "Wrap filling",
        description: "Choose the main filling for your wrap.",
        minSelect: 1,
        maxSelect: 1,
        options: [
          { name: "Grilled chicken", priceDeltaCents: 0, isDefault: true },
          { name: "Beef", priceDeltaCents: 800 },
          { name: "Falafel", priceDeltaCents: 0 },
          { name: "Bacon", priceDeltaCents: 600 },
        ],
      },
      {
        key: "wrap-scone-extras",
        name: "Wrap and scone extras",
        description: "Add a topping or side to your wrap or scone.",
        minSelect: 0,
        maxSelect: 4,
        options: [
          { name: "Avocado", priceDeltaCents: 1200 },
          { name: "Cheddar", priceDeltaCents: 600 },
          { name: "Fried egg", priceDeltaCents: 700 },
          { name: "Chips", priceDeltaCents: 800 },
        ],
      },
      {
        key: "morning-drinks",
        name: "Morning drinks",
        description: "Add a drink to your breakfast or scone.",
        minSelect: 0,
        maxSelect: 1,
        options: [
          { name: "Cappuccino", priceDeltaCents: 1500 },
          { name: "Hot chocolate", priceDeltaCents: 1500 },
          { name: "Cold orange juice", priceDeltaCents: 1800 },
          { name: "Bottled water", priceDeltaCents: 800 },
        ],
      },
    ],
  },
];

export const seedProducts: SeedProduct[] = [
  // Macfarlane Kota Co.
  {
    key: "classic-quarter-kota",
    vendorKey: "macfarlane-kota",
    categorySlug: "kota",
    name: "Classic Quarter Kota",
    description: "A toasted quarter loaf filled with polony, cheddar, chips and mild atchar.",
    basePriceCents: 4500,
    prepMinutes: 15,
    featured: true,
    portionInfo: "One quarter loaf; serves 1",
    ingredients: ["White quarter loaf", "Polony", "Cheddar", "Potato chips", "Atchar"],
    allergens: ["Gluten", "Dairy"],
    modifierGroupKeys: ["kota-size", "kota-extras", "drink-addons"],
  },
  {
    key: "chicken-kota",
    vendorKey: "macfarlane-kota",
    categorySlug: "kota",
    name: "Chicken Kota",
    description: "A generous quarter loaf with grilled chicken, chips, cheese and atchar.",
    basePriceCents: 5500,
    prepMinutes: 18,
    portionInfo: "One quarter loaf; serves 1",
    ingredients: ["White quarter loaf", "Grilled chicken", "Potato chips", "Cheddar", "Atchar"],
    allergens: ["Gluten", "Dairy"],
    modifierGroupKeys: ["kota-size", "kota-extras", "drink-addons"],
  },
  {
    key: "golden-chips",
    vendorKey: "macfarlane-kota",
    categorySlug: "chips",
    name: "Golden Chips",
    description: "Crispy skin-on chips served with a choice of savoury extras.",
    basePriceCents: 2500,
    prepMinutes: 12,
    portionInfo: "Regular serving; serves 1",
    ingredients: ["Potato chips", "Salt"],
    modifierGroupKeys: ["kota-extras", "drink-addons"],
  },
  {
    key: "peri-peri-chips",
    vendorKey: "macfarlane-kota",
    categorySlug: "chips",
    name: "Peri-Peri Chips",
    description: "Golden chips tossed in a spicy peri-peri seasoning.",
    basePriceCents: 3000,
    prepMinutes: 12,
    portionInfo: "Regular serving; serves 1",
    ingredients: ["Potato chips", "Peri-peri seasoning"],
    modifierGroupKeys: ["kota-extras", "drink-addons"],
  },
  {
    key: "iced-tea",
    vendorKey: "macfarlane-kota",
    categorySlug: "cold-drinks",
    name: "Iced Tea",
    description: "A chilled, lightly sweetened black tea served over ice.",
    basePriceCents: 1500,
    prepMinutes: 2,
    portionInfo: "500ml bottle",
    ingredients: ["Black tea", "Water", "Sugar"],
    modifierGroupKeys: [],
  },
  {
    key: "orange-fanta",
    vendorKey: "macfarlane-kota",
    categorySlug: "cold-drinks",
    name: "Orange Fanta",
    description: "A chilled orange fizzy drink in a 330ml bottle.",
    basePriceCents: 1200,
    prepMinutes: 1,
    portionInfo: "330ml bottle",
    ingredients: ["Carbonated water", "Sugar", "Orange flavouring"],
    modifierGroupKeys: [],
  },

  // Varsity Grill Hatfield
  {
    key: "flame-grilled-beef-burger",
    vendorKey: "varsity-grill",
    categorySlug: "burgers",
    name: "Flame-Grilled Beef Burger",
    description: "A beef patty with cheddar, lettuce, tomato and burger sauce in a sesame bun.",
    basePriceCents: 6500,
    prepMinutes: 20,
    featured: true,
    portionInfo: "Single patty; serves 1",
    ingredients: ["Beef patty", "Sesame bun", "Cheddar", "Lettuce", "Tomato", "Burger sauce"],
    allergens: ["Gluten", "Dairy", "Sesame"],
    modifierGroupKeys: ["burger-size", "burger-toppings", "grill-sauces"],
  },
  {
    key: "double-cheese-burger",
    vendorKey: "varsity-grill",
    categorySlug: "burgers",
    name: "Double Cheese Burger",
    description: "Two beef patties, double cheddar and crispy onions in a toasted bun.",
    basePriceCents: 7500,
    promoPriceCents: 6900,
    prepMinutes: 22,
    portionInfo: "Two patties; serves 1",
    ingredients: ["Beef patties", "Toasted bun", "Cheddar", "Crispy onions", "Burger sauce"],
    allergens: ["Gluten", "Dairy"],
    modifierGroupKeys: ["burger-size", "burger-toppings", "grill-sauces"],
  },
  {
    key: "peri-peri-chicken-meal",
    vendorKey: "varsity-grill",
    categorySlug: "chicken-meals",
    name: "Peri-Peri Chicken Meal",
    description: "Peri-peri grilled chicken with chips and a cooling coleslaw.",
    basePriceCents: 6800,
    prepMinutes: 25,
    portionInfo: "One chicken portion with chips and coleslaw",
    ingredients: ["Chicken", "Peri-peri marinade", "Potato chips", "Coleslaw"],
    allergens: ["Gluten", "Dairy", "Egg"],
    modifierGroupKeys: ["grill-sauces"],
  },
  {
    key: "grilled-chicken-chips",
    vendorKey: "varsity-grill",
    categorySlug: "chicken-meals",
    name: "Grilled Chicken and Chips",
    description: "A juicy grilled chicken portion served with golden chips.",
    basePriceCents: 5900,
    prepMinutes: 25,
    portionInfo: "One chicken portion with chips",
    ingredients: ["Chicken", "Potato chips", "Herbs", "Oil"],
    modifierGroupKeys: ["grill-sauces"],
  },
  {
    key: "skin-on-fries",
    vendorKey: "varsity-grill",
    categorySlug: "chips",
    name: "Skin-On Fries",
    description: "Crunchy skin-on fries with a sprinkle of sea salt.",
    basePriceCents: 2200,
    prepMinutes: 15,
    portionInfo: "Regular serving; serves 1",
    ingredients: ["Potato chips", "Sea salt"],
    modifierGroupKeys: ["grill-sauces"],
  },
  {
    key: "chicken-wings-box",
    vendorKey: "varsity-grill",
    categorySlug: "chicken-meals",
    name: "Chicken Wings Box",
    description: "Six glazed chicken wings with a dipping sauce of your choice.",
    basePriceCents: 5500,
    prepMinutes: 22,
    isAvailable: false,
    stockQuantity: 0,
    portionInfo: "Six wings",
    ingredients: ["Chicken wings", "Glaze"],
    allergens: ["Soy"],
    modifierGroupKeys: ["grill-sauces"],
  },

  // UNIVEN Pap & Pot
  {
    key: "build-your-own-pap-plate",
    vendorKey: "univen-pap",
    categorySlug: "pap-and-meat",
    name: "Build-Your-Own Pap Plate",
    description: "Choose your pap portion, protein and traditional sides for a custom plate.",
    basePriceCents: 4500,
    prepMinutes: 25,
    portionInfo: "Build your own plate; serves 1",
    ingredients: ["Maize meal", "Protein choice", "Traditional sides"],
    modifierGroupKeys: ["pap-portion", "protein-choice", "traditional-sides"],
  },
  {
    key: "pap-beef-stew",
    vendorKey: "univen-pap",
    categorySlug: "pap-and-meat",
    name: "Pap and Beef Stew",
    description: "Soft pap served with slow-cooked beef stew and vegetables.",
    basePriceCents: 5500,
    prepMinutes: 25,
    featured: true,
    portionInfo: "Regular pap with beef stew; serves 1",
    ingredients: ["Maize meal", "Beef", "Onion", "Carrot", "Tomato"],
    modifierGroupKeys: ["pap-portion", "traditional-sides"],
  },
  {
    key: "pap-chicken-stew",
    vendorKey: "univen-pap",
    categorySlug: "pap-and-meat",
    name: "Pap and Chicken Stew",
    description: "Tender chicken in a rich tomato gravy served with soft pap.",
    basePriceCents: 5200,
    prepMinutes: 25,
    portionInfo: "Regular pap with chicken stew; serves 1",
    ingredients: ["Maize meal", "Chicken", "Onion", "Tomato", "Spices"],
    modifierGroupKeys: ["pap-portion", "traditional-sides"],
  },
  {
    key: "mogodu-and-pap",
    vendorKey: "univen-pap",
    categorySlug: "pap-and-meat",
    name: "Mogodu and Pap",
    description: "Slow-cooked tripe in a savoury gravy with a serving of pap.",
    basePriceCents: 6000,
    prepMinutes: 30,
    portionInfo: "Regular pap with mogodu; serves 1",
    ingredients: ["Tripe", "Maize meal", "Onion", "Spices"],
    modifierGroupKeys: ["pap-portion", "traditional-sides"],
  },
  {
    key: "pap-and-chakalaka",
    vendorKey: "univen-pap",
    categorySlug: "pap-and-meat",
    name: "Pap and Chakalaka",
    description: "Soft pap with a vegetable chakalaka and a choice of side.",
    basePriceCents: 3800,
    prepMinutes: 20,
    portionInfo: "Regular pap with chakalaka; serves 1",
    ingredients: ["Maize meal", "Chakalaka vegetables", "Onion", "Tomato", "Spices"],
    dietary: ["Vegan", "Vegetarian"],
    modifierGroupKeys: ["pap-portion", "traditional-sides"],
  },
  {
    key: "pap-russian-sausage",
    vendorKey: "univen-pap",
    categorySlug: "pap-and-meat",
    name: "Pap and Russian Sausage",
    description: "Fried Russian sausage served with pap and your choice of side.",
    basePriceCents: 4800,
    prepMinutes: 20,
    portionInfo: "Regular pap with sausage; serves 1",
    ingredients: ["Maize meal", "Russian sausage", "Onion"],
    allergens: ["Gluten"],
    modifierGroupKeys: ["pap-portion", "traditional-sides"],
  },

  // Campus Slice Lynnwood
  {
    key: "classic-cheese-pizza",
    vendorKey: "campus-slice",
    categorySlug: "pizza",
    name: "Classic Cheese Pizza",
    description: "A freshly baked pizza with tomato sauce and plenty of mozzarella.",
    basePriceCents: 7500,
    prepMinutes: 25,
    portionInfo: "Regular 25cm pizza; serves 2",
    ingredients: ["Pizza dough", "Tomato sauce", "Mozzarella"],
    allergens: ["Gluten", "Dairy"],
    dietary: ["Vegetarian"],
    modifierGroupKeys: ["pizza-size", "pizza-toppings", "pizza-sauces"],
  },
  {
    key: "pepperoni-pizza",
    vendorKey: "campus-slice",
    categorySlug: "pizza",
    name: "Pepperoni Pizza",
    description: "Tomato sauce, mozzarella and pepperoni on a crisp baked base.",
    basePriceCents: 8900,
    prepMinutes: 25,
    featured: true,
    portionInfo: "Regular 25cm pizza; serves 2",
    ingredients: ["Pizza dough", "Tomato sauce", "Mozzarella", "Pepperoni"],
    allergens: ["Gluten", "Dairy"],
    modifierGroupKeys: ["pizza-size", "pizza-toppings", "pizza-sauces"],
  },
  {
    key: "veggie-garden-pizza",
    vendorKey: "campus-slice",
    categorySlug: "pizza",
    name: "Veggie Garden Pizza",
    description: "Mozzarella with mushrooms, onions, peppers and black olives.",
    basePriceCents: 8200,
    prepMinutes: 25,
    portionInfo: "Regular 25cm pizza; serves 2",
    ingredients: ["Pizza dough", "Tomato sauce", "Mozzarella", "Mushrooms", "Onions", "Peppers", "Black olives"],
    allergens: ["Gluten", "Dairy"],
    dietary: ["Vegetarian"],
    modifierGroupKeys: ["pizza-size", "pizza-toppings", "pizza-sauces"],
  },
  {
    key: "margherita-pizza",
    vendorKey: "campus-slice",
    categorySlug: "pizza",
    name: "Margherita Pizza",
    description: "A simple pizza with tomato sauce, mozzarella and fresh basil.",
    basePriceCents: 7200,
    prepMinutes: 25,
    portionInfo: "Regular 25cm pizza; serves 2",
    ingredients: ["Pizza dough", "Tomato sauce", "Mozzarella", "Basil"],
    allergens: ["Gluten", "Dairy"],
    dietary: ["Vegetarian"],
    modifierGroupKeys: ["pizza-size", "pizza-toppings", "pizza-sauces"],
  },
  {
    key: "pizza-cold-drink-pack",
    vendorKey: "campus-slice",
    categorySlug: "pizza",
    name: "Pizza and Cold Drink Pack",
    description: "A regular cheese pizza paired with a chilled 330ml cola.",
    basePriceCents: 9500,
    promoPriceCents: 8900,
    prepMinutes: 25,
    portionInfo: "One regular pizza and one 330ml drink; serves 2",
    ingredients: ["Pizza dough", "Tomato sauce", "Mozzarella", "Cola"],
    allergens: ["Gluten", "Dairy"],
    dietary: ["Vegetarian"],
    modifierGroupKeys: ["pizza-size", "pizza-toppings", "pizza-sauces"],
  },
  {
    key: "iced-cola",
    vendorKey: "campus-slice",
    categorySlug: "cold-drinks",
    name: "Iced Cola",
    description: "A chilled cola served in a 330ml bottle.",
    basePriceCents: 1200,
    prepMinutes: 1,
    portionInfo: "330ml bottle",
    ingredients: ["Carbonated water", "Sugar", "Cola flavouring"],
    modifierGroupKeys: [],
  },

  // Sunrise Student Eats
  {
    key: "build-your-own-wrap",
    vendorKey: "sunrise-eats",
    categorySlug: "wraps",
    name: "Build-Your-Own Wrap",
    description: "Choose a filling and add your favourite wrap extras.",
    basePriceCents: 4500,
    prepMinutes: 12,
    portionInfo: "One large wrap; serves 1",
    ingredients: ["Tortilla", "Filling choice", "Lettuce", "Tomato"],
    allergens: ["Gluten"],
    modifierGroupKeys: ["wrap-filling", "wrap-scone-extras"],
  },
  {
    key: "peri-peri-chicken-wrap",
    vendorKey: "sunrise-eats",
    categorySlug: "wraps",
    name: "Peri-Peri Chicken Wrap",
    description: "A toasted wrap with peri-peri chicken, lettuce and tomato.",
    basePriceCents: 5200,
    prepMinutes: 12,
    featured: true,
    portionInfo: "One large wrap; serves 1",
    ingredients: ["Tortilla", "Peri-peri chicken", "Lettuce", "Tomato"],
    allergens: ["Gluten"],
    modifierGroupKeys: ["wrap-scone-extras"],
  },
  {
    key: "classic-breakfast-scone",
    vendorKey: "sunrise-eats",
    categorySlug: "scones",
    name: "Classic Breakfast Scone",
    description: "A warm butter scone served with jam and your choice of extra.",
    basePriceCents: 2800,
    prepMinutes: 10,
    portionInfo: "One large scone; serves 1",
    ingredients: ["Flour", "Butter", "Milk", "Egg", "Jam"],
    allergens: ["Gluten", "Dairy", "Egg"],
    dietary: ["Vegetarian"],
    modifierGroupKeys: ["wrap-scone-extras", "morning-drinks"],
  },
  {
    key: "egg-and-cheese-breakfast-roll",
    vendorKey: "sunrise-eats",
    categorySlug: "breakfast-meals",
    name: "Egg and Cheese Breakfast Roll",
    description: "A soft roll filled with scrambled egg, cheddar and tomato.",
    basePriceCents: 3500,
    prepMinutes: 12,
    portionInfo: "One breakfast roll; serves 1",
    ingredients: ["Bread roll", "Egg", "Cheddar", "Tomato"],
    allergens: ["Gluten", "Dairy", "Egg"],
    dietary: ["Vegetarian"],
    modifierGroupKeys: ["wrap-scone-extras", "morning-drinks"],
  },
  {
    key: "full-breakfast-plate",
    vendorKey: "sunrise-eats",
    categorySlug: "breakfast-meals",
    name: "Full Breakfast Plate",
    description: "Eggs, bacon, baked beans, toast and grilled tomato for a full breakfast.",
    basePriceCents: 5500,
    prepMinutes: 15,
    portionInfo: "Full breakfast; serves 1",
    ingredients: ["Eggs", "Bacon", "Baked beans", "Toast", "Tomato"],
    allergens: ["Gluten", "Egg"],
    modifierGroupKeys: ["wrap-scone-extras", "morning-drinks"],
  },
  {
    key: "cold-orange-juice",
    vendorKey: "sunrise-eats",
    categorySlug: "cold-drinks",
    name: "Cold Orange Juice",
    description: "Freshly squeezed orange juice served chilled in a 330ml bottle.",
    basePriceCents: 1800,
    prepMinutes: 3,
    portionInfo: "330ml bottle",
    ingredients: ["Oranges", "Water"],
    modifierGroupKeys: [],
  },
];

export function validateSeedData(): void {
  const categories = new Set<string>();
  const vendors = new Set<string>();
  const products = new Set<string>();
  let groupCount = 0;
  let optionCount = 0;

  for (const category of seedCategories) {
    if (categories.has(category.slug)) throw new Error(`Duplicate seed category slug: ${category.slug}`);
    categories.add(category.slug);
  }
  for (const vendor of seedVendors) {
    if (vendors.has(vendor.key) || vendors.has(vendor.slug)) throw new Error(`Duplicate seed vendor: ${vendor.key}`);
    vendors.add(vendor.key);
    vendors.add(vendor.slug);
    const groupKeys = new Set<string>();
    for (const group of vendor.modifierGroups) {
      if (groupKeys.has(group.key)) throw new Error(`Duplicate modifier group ${group.key} for ${vendor.key}`);
      groupKeys.add(group.key);
      groupCount += 1;
      const optionNames = new Set<string>();
      for (const option of group.options) {
        if (optionNames.has(option.name)) throw new Error(`Duplicate option ${option.name} in ${group.key}`);
        optionNames.add(option.name);
        optionCount += 1;
      }
    }
  }
  for (const product of seedProducts) {
    if (products.has(product.key)) throw new Error(`Duplicate seed product: ${product.key}`);
    products.add(product.key);
    if (!vendors.has(product.vendorKey)) throw new Error(`Unknown vendor for product: ${product.key}`);
    if (!categories.has(product.categorySlug)) throw new Error(`Unknown category for product: ${product.key}`);
    const vendor = seedVendors.find((item) => item.key === product.vendorKey)!;
    const groupKeys = new Set(vendor.modifierGroups.map((group) => group.key));
    for (const groupKey of product.modifierGroupKeys) {
      if (!groupKeys.has(groupKey)) throw new Error(`Unknown modifier group ${groupKey} for product: ${product.key}`);
    }
  }

  if (seedVendors.length !== 5 || seedCategories.length !== 10 || seedProducts.length !== 30) {
    throw new Error("Seed data must contain five vendors, ten categories and thirty products");
  }
  if (groupCount !== 15 || optionCount < 40) {
    throw new Error("Seed data must contain fifteen modifier groups and at least forty options");
  }
}
