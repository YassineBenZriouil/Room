/**
 * Single words in plain English that most people can draw. Lower case letters only.
 * The length is public, so every length needs more words than a guesser has tries.
 */
export const WORDS: readonly string[] = `
  acorn airplane anchor ant apple arrow axe backpack ball balloon banana barn basket bat beach
  bear bed bee bell bench bicycle bird blanket boat book boot bottle bowl box branch bread
  bridge broom brush bucket bus button cactus cage cake camel camera campfire candle canoe car
  carrot castle cat chain chair cheese cherry chimney circus clock cloud clown coconut compass
  cookie corn cow crab crayon crown cup deer diamond dice dinosaur dog doll dolphin donkey door
  dragon drum duck eagle ear egg elephant elevator envelope eye feather fence finger fish flag
  flower fork fountain fox frog garden ghost giraffe glasses globe glove goat grapes guitar
  hammer hat helmet honey horse hospital house iceberg igloo island jacket jar kangaroo kettle
  key kitchen kite knee ladder lamp leaf lemon lion magnet map mermaid mirror mitten monkey moon
  mop mountain mouse mushroom necklace needle nest net octopus onion orange owl pancake peach
  peacock pear pencil penguin piano picnic pillow pirate pizza planet pocket popcorn puzzle
  pyramid rabbit rainbow robot rocket roof rose ruler sandwich scarf scissors shark sheep shell
  ship shoe shovel snail snake snowman sock spider spoon squirrel stairs star suitcase sun swing
  sword table teapot tent tiger toaster tooth tractor train treasure tree trumpet turtle
  umbrella unicorn vase violin volcano wagon wallet whale wheel whistle window windmill witch
  wizard yacht zebra zipper
`
  .trim()
  .split(/\s+/);
