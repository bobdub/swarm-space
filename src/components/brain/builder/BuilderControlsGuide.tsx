/**
 * BuilderControlsGuide — every control in the Brain, in the builder's
 * Options tab. The world itself carries no help tips: the only words on
 * screen are buttons, and what is happening right now.
 *
 * Desktop lists the keys, a phone lists the touches. When a control is added
 * or changed, change its line here.
 */
import { useState } from 'react';
import { ChevronDown, ChevronUp, Gamepad2 } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';

interface Control {
  does: string;
  /** Keys that do it on desktop; `also` is the mouse way. */
  keys?: string[];
  also: string;
  /** How it is done by touch. */
  touch: string;
}

interface ControlGroup {
  id: string;
  label: string;
  controls: Control[];
}

export const CONTROL_GROUPS: ControlGroup[] = [
  {
    id: 'walking',
    label: 'Moving and looking',
    controls: [
      { does: 'Walk', keys: ['W', 'A', 'S', 'D'], also: 'or the arrow keys, or drag the joystick', touch: 'Drag the joystick' },
      { does: 'Look around', also: 'Drag the world', touch: 'Drag the world' },
      { does: 'Run', keys: ['Shift'], also: 'or the bolt button', touch: 'Tap the bolt button' },
      { does: 'Jump', keys: ['Space'], also: 'or the up arrow button', touch: 'Tap the up arrow button' },
      { does: 'Close-up or over-the-shoulder view (always close-up in a house)', keys: ['V'], also: 'or the view button at the top', touch: 'Tap the three dots at the top, then the view' },
      { does: 'Star log', keys: ['L'], also: 'or the star log button at the top', touch: 'Tap the three dots at the top, then Star log' },
      { does: 'Talk to a villager', also: 'Stand close, then press and hold on them until the ring fills', touch: 'Stand close, then press and hold on them until the ring fills' },
      { does: 'Move or resize the window of a talk with a villager', also: 'Drag it by its top to move it, or by a corner to resize it', touch: 'Drag it by its top to move it, or by a corner to resize it' },
      { does: 'Use what a prompt offers', also: 'Press and hold it until the ring fills', touch: 'Press and hold it until the ring fills' },
    ],
  },
  {
    id: 'screens',
    label: 'Cameras and shared screens',
    controls: [
      {
        does: "Hide someone else's camera, or show it again, for you only",
        also: 'Click the eye on their picture',
        touch: 'Tap the eye on their picture',
      },
      { does: "Close someone else's shared screen, for you only", also: 'Click the cross at the top of its window', touch: 'Tap the cross at the top of its window' },
      {
        does: 'Watch it again',
        also: 'Click the gold screen button at the top',
        touch: 'Tap the gold screen button at the top',
      },
    ],
  },
  {
    id: 'building',
    label: 'Building',
    controls: [
      { does: 'Open or close this panel', keys: ['B'], also: 'Esc closes it too', touch: 'Tap the hammer' },
      { does: 'Place an item', also: 'Pick it here, walk it onto your own land (on the Earth, the Moon or a planet), then Place', touch: 'Pick it here, walk it onto your own land (on the Earth, the Moon or a planet), then tap Place' },
      { does: 'Turn it', keys: ['R'], also: 'or the turn buttons under the joystick', touch: 'Tap the turn buttons under the joystick' },
      { does: 'Put it back', keys: ['Esc'], also: 'or the cross', touch: 'Tap the cross' },
      { does: 'Hang a picture', also: 'Choose Hang in the Lab, pick the picture in the Lab tab, then click a wall you own, inside or out', touch: 'Choose Hang in the Lab, pick the picture in the Lab tab, then tap a wall you own, inside or out' },
      { does: 'Teach Infinity to paint something', also: 'In Infinity paints, click Teach now, type what it is, paint it, then Teach. A name you type for a Lab drawing teaches it too', touch: 'In Infinity paints, tap Teach now, type what it is, paint it, then Teach. A name you type for a Lab drawing teaches it too' },
      { does: 'Let Infinity paint', also: 'In the Main Brain, open the Lab tab here and click Infinity paints. Only what you keep is shared', touch: 'In the Main Brain, open the Lab tab here and tap Infinity paints. Only what you keep is shared' },
      { does: 'Raise a ghost building', also: 'Press and hold its prompt', touch: 'Press and hold its prompt' },
      { does: 'Move, decorate or delete a building', also: 'Click it, then choose. Cancel leaves it as it is', touch: 'Tap it, then choose. Cancel leaves it as it is' },
      { does: 'Move it to another spot', also: 'After choosing Move, click the new spot, turn it, then press Place under the joystick', touch: 'After choosing Move, tap the new spot or drag it there, turn it, then tap Place under the joystick' },
      { does: 'Put back a deleted building', also: 'Under Deleted buildings, on this tab, for 30 days', touch: 'Under Deleted buildings, on this tab, for 30 days' },
      {
        does: 'Claim free land',
        also: 'Take the Boundary Marker from Tools, then press and hold a grid block. It shows the price, and works on the Moon and the planets too',
        touch: 'Take the Boundary Marker from Tools, then press and hold its flag button. It shows the price, and works on the Moon and the planets too',
      },
      {
        does: 'Build a road',
        also: 'Claim the land first, then set the Boundary Marker to Road and press and hold your block. The land becomes public for good, with no refund',
        touch: 'Claim the land first, then set the Boundary Marker to Road and press and hold its flag button. The land becomes public for good, with no refund',
      },
      {
        does: 'Break or re-lay a road',
        also: 'Swing an axe or a pick at it. The ground stays public, and anyone can lay a road on it again',
        touch: 'Tap the road, then swing an axe or a pick. The ground stays public, and anyone can lay a road on it again',
      },
      {
        does: 'Ride a unicycle',
        also: 'Make one in the Tools tab here and you are on it. It coasts, leans into turns and rolls faster downhill. Pull back to brake. The X button gets you off; click it to ride again',
        touch: 'Make one in the Tools tab here and you are on it. It coasts, leans into turns and rolls faster downhill. Pull back to brake. The X button gets you off; tap it to ride again',
      },
      { does: 'Buy land', also: 'Click its For Sale sign, or open the Market tab here', touch: 'Tap its For Sale sign, or open the Market tab here' },
      { does: 'Leave tokens for others to find', also: 'Open the Drops tab here, enter an amount and press Drop. It lies where you stand', touch: 'Open the Drops tab here, enter an amount and tap Drop. It lies where you stand' },
      { does: 'Pick up dropped tokens', also: 'Walk up to the coin and click it. You need to be connected to a peer', touch: 'Walk up to the coin and tap it. You need to be connected to a peer' },
      { does: 'Sell land', also: 'Open the Market tab here. The whole price goes to you', touch: 'Open the Market tab here. The whole price goes to you' },
    ],
  },
  {
    id: 'living',
    label: 'Gathering and hunting',
    controls: ([
      ['Gather water', 'Stand at the edge of the sea or a pond and use a Bucket. It reaches for the nearest water'],
      ['Dig and fill holes on the Earth', 'Only on land you have claimed. A Shovel or Bucket breaks new ground, a Shovel deepens it to the rock (20 m), a Pick breaks the rock, and the Prospector\'s Pick takes the gold (52 m). Diamond under the gold is the bottom'],
      ['Get out of a hole', 'Press Climb out. In a wide pit on the Moon or a planet, walk up to its wall first'],
      ['Dig on the Moon and the planets', 'On your own land, use a Shovel or a Pick: the block in front of you goes down half a metre. A green line shows where you may. Walk into the hole to go down it'],
      ['Raise or level ground there', 'Hold a Shovel. Raise puts Dirt under the block in front of you. Level makes it as high as where you stand'],
      ['Mine there', 'Dig on below 6 m. The rock starts at 20 m and takes a Pick. From 40 m down lie obsidian on Cindra, copper on Verdane and ice crystals on Nivara. At 52 m the Prospector\'s Pick takes fire gems, jade, silver, or gold on the Moon. On Verdane a fall into a mine hurts'],
      ['Scoop salt', 'Use a Shovel on beach sand. No land needed, and the next high tide smooths the mark'],
      ['Pick fruit, flowers and honey, collect eggs', 'Take a Bucket and use it beside them. Eggs in a nest need a Bucket too'],
      ['Fell a tree', 'Use an Axe on it, four cuts'],
      ['Catch a chicken', 'Use a Stone Knife beside it'],
      ['Catch fish and sharks', 'Cast a Fishing Rod. Sharks come close to shore at night'],
      ['Break a hive', 'Any tool but a Bucket. No honey, and the bees move house'],
      ['Tell queen bees apart', 'The queen sits at her hive\'s entrance. She is longer than her workers, and her colours are the ones she inherited'],
      ['Evolved creatures and plants', 'Work them by what they are most like. Take as many as you find. What you kill is dead for everyone, and its kind lives on only from those you leave. Kill them all and that kind is gone from there for good'],
      ['Discover a species', 'With any tool in hand, click or tap an evolved creature or plant. It goes in the Discovered tab here, where you can name it while connected if no one has'],
      ['Dragons', 'Not for hunting: they hunt you. Run'],
    ] as const).map(([does, says]) => ({ does, also: says, touch: says })),
  },
  {
    id: 'raven',
    label: 'The Raven',
    controls: [
      { does: 'Talk, use a station, take a post or the controls, go through the tavern door', keys: ['E'], also: 'Hold it, or hold the prompt', touch: 'Press and hold the prompt' },
      { does: 'Shoo Bob the cat off her place', keys: ['Q'], also: 'Hold it beside her, or hold the prompt', touch: 'Press and hold the prompt beside her' },
      { does: 'Leave a post', also: 'Walk away from it', touch: 'Walk away from it' },
      { does: 'Get out of a bunk', keys: ['W', 'A', 'S', 'D'], also: 'or "Get up"', touch: 'Tap "Get up", or use the joystick' },
      { does: 'Watch DWMW on the bunk room’s screen', keys: ['E'], also: 'Hold it at the screen, or hold the prompt', touch: 'Press and hold the prompt at the screen' },
      { does: 'Fill the window with DWMW', also: 'Click "Maximize"', touch: 'Tap "Maximize"' },
      { does: 'Put DWMW back on the ship’s screen, still playing', keys: ['Esc'], also: 'or "Back to the ship"', touch: 'Tap "Back to the ship"' },
      { does: 'Stop DWMW', also: 'Click "Turn off", or leave the bunk rooms', touch: 'Tap "Turn off", or leave the bunk rooms' },
      { does: 'Lift off and climb', keys: ['Space'], also: 'Hold it, or the up button', touch: 'Hold the up button' },
      { does: 'Come down and land', keys: ['C'], also: 'Hold it, or the down button', touch: 'Hold the down button' },
      { does: 'Speed', keys: ['W', 'S'], also: 'or the joystick', touch: 'Joystick up and down' },
      { does: 'Turn', keys: ['A', 'D'], also: 'or the joystick', touch: 'Joystick left and right' },
      { does: 'Look about while flying', also: 'Drag. Your view comes back to the bow when you steer', touch: 'Drag. Your view comes back to the bow when you steer' },
      { does: 'In space: tip her nose up or down', keys: ['Space', 'C'], also: 'or hold the up and down buttons. After climbing into space, let go once first', touch: 'Hold the up or down button. After climbing into space, let go once first' },
      { does: 'In space: go faster, or slow down', keys: ['W', 'S'], also: 'She keeps her speed when you let go of the key. S stops her; press it again to go astern', touch: 'Joystick up and down. She keeps her speed when you let go. Down stops her; let go and pull down again to go astern' },
      { does: 'In space: choose which world to head for', also: 'Click the line that says how far it is', touch: 'Tap the line that says how far it is' },
      { does: 'In space: go outside on a rope', keys: ['E'], also: 'Hold it at the button by the back door', touch: 'Press and hold the prompt at the button by the back door' },
      { does: 'Drop or raise the anchor, in space or landed', keys: ['E'], also: 'Hold it at the anchor button, across the back door from the way out. Down, she waits while any of her crew is online', touch: 'Press and hold the prompt at the anchor button, across the back door from the way out. Down, she waits while any of her crew is online' },
      { does: 'Outside: push off the way you look', keys: ['W', 'A', 'S', 'D'], also: 'or the joystick', touch: 'Joystick' },
      { does: 'Outside: come back aboard', keys: ['E'], also: 'Hold it, or hold the rope', touch: 'Press and hold the rope, or its button' },
      { does: 'Autopilot: she flies to a place and lands by herself', also: 'Click "Autopilot" at the controls and choose. Steer, or click it again, to take her back', touch: 'Tap "Autopilot" at the controls and choose. Steer, or tap it again, to take her back' },
      { does: 'Let go of the controls', keys: ['E'], also: 'Hold it, or hold "Let go"', touch: 'Press and hold "Let go"' },
    ],
  },
  {
    id: 'map',
    label: 'The map',
    controls: [
      { does: 'Open or close it, make it larger, zoom', also: 'The compass button, then the buttons on the map', touch: 'Tap the compass button, then the buttons on the map' },
      ...([
        ['On the Earth', 'North is up. The arrow is you, pointing the way you face. The map’s width is shown at the bottom left'],
        ['Places', '🏠 home, 🚩 your land, 🌋 volcano, 🍺 bar, 🔥 fire pit (dim when cold), 🐝 hive, 🥚 nest, ▲ mountain'],
        ['Find The Raven', '🐦‍⬛ is the ship. An arrow at the edge points to her when she is off the map, and the line under it says how far she is, or which world she is on'],
        ['Colours', 'Violet: other people. Amber: portals. Gold: your boat. White: others’ boats'],
        ['On the Moon and the planets', 'The ground round you, north up. Green: your land. Orange: other people’s. Grey: roads. Dark squares: what is built. Bright cracks on Cindra: lava. Zoom in for the squares you can claim'],
        ['In space', 'You are in the middle, seen from above, with the ship’s bow up'],
        ['Above and below you', '▲ is above you, ▼ is below you'],
        ['At the edge of the space map', 'The way to the Sun (☀), to the star figures you have found, and to anything off the map'],
      ] as const).map(([does, says]) => ({ does, also: says, touch: says })),
    ],
  },
  {
    id: 'boat',
    label: 'Boats',
    controls: [
      { does: 'Sail up or down, at the wheel', keys: ['W', 'S'], also: 'or hold the arrow buttons', touch: 'Hold the arrow buttons' },
      { does: 'Steer, at the wheel', keys: ['A', 'D'], also: 'or the joystick', touch: 'Joystick left and right' },
      { does: 'Anchor', keys: ['G'], also: 'or the anchor button', touch: 'Tap the anchor button' },
      { does: 'Row, at the oars', keys: ['W', 'A', 'S', 'D'], also: 'or the joystick', touch: 'Drag the joystick' },
      { does: 'Push off when stuck', keys: ['R'], also: 'or "Push off"', touch: 'Tap "Push off"' },
      { does: 'Step ashore or over the side', keys: ['X'], also: 'or hold the prompt', touch: 'Press and hold the prompt' },
    ],
  },
  {
    id: 'fishing',
    label: 'Fishing',
    controls: [
      { does: 'Cast, hook and reel', keys: ['F'], also: 'or the Cast button', touch: 'Tap the Cast button' },
      { does: 'Borrow a rod', also: 'Hold the prompt at the rack by the village pond', touch: 'Hold the prompt at the rack by the village pond' },
      { does: 'Make your own rod', also: 'Choose Fish in the Lab and draw it. Strong materials suit sharks, supple ones fish', touch: 'Choose Fish in the Lab and draw it. Strong materials suit sharks, supple ones fish' },
      { does: 'Catch a shark', also: 'Hold your own rod and cast near a fin, then haul it in', touch: 'Hold your own rod and cast near a fin, then haul it in' },
      { does: 'Land a fish', also: 'Strike while the marker is in the gold', touch: 'Strike while the marker is in the gold' },
    ],
  },
  {
    id: 'pub',
    label: 'In the bar',
    controls: [
      { does: 'Sit or play', also: 'Press and hold the prompt', touch: 'Press and hold the prompt' },
      { does: 'Reserve the big screen', also: 'Up the stairs in the lounge, hold the prompt by the screen, then pay for 15 minutes or more', touch: 'Up the stairs in the lounge, hold the prompt by the screen, then pay for 15 minutes or more' },
      { does: 'Get popcorn, soda or candy', also: 'Hold the prompt at the bar and open Snacks, or at the snack stand upstairs in the lounge or the arcade', touch: 'Hold the prompt at the bar and open Snacks, or at the snack stand upstairs in the lounge or the arcade' },
      { does: 'Play or add a game', also: 'Up the stairs and through the lounge to the arcade. Hold the prompt at a cabinet, or at the desk to add yours', touch: 'Up the stairs and through the lounge to the arcade. Hold the prompt at a cabinet, or at the desk to add yours' },
      { does: 'Play the Quantum Quiz', also: 'Walk up to the lit sheet on the bar and click "Pick up the quiz"', touch: 'Walk up to the lit sheet on the bar and tap "Pick up the quiz"' },
      { does: 'See your own local time', also: 'Click "Your local time" under the clock in the pub', touch: 'Tap "Your local time" under the clock in the pub' },
      { does: 'Leave the table or stand up', keys: ['Q'], also: 'or walk away', touch: 'Walk away, or tap "Stand up"' },
    ],
  },
  {
    id: 'chat',
    label: 'Chat',
    controls: [
      { does: 'Send pictures', also: 'Click the picture button beside the message box, or paste or drop them on the chat', touch: 'Tap the picture button beside the message box' },
      { does: 'See a picture large, or save it', also: 'Click it', touch: 'Tap it' },
      { does: 'React to a message', also: 'Point at it and click the smiley', touch: 'Tap the smiley beside it' },
      { does: 'Join a reaction, or take yours back', also: 'Click the emoji under the message', touch: 'Tap the emoji under the message' },
    ],
  },
];

export function BuilderControlsGuide() {
  const mobile = useIsMobile();
  const [open, setOpen] = useState<string | null>('walking');

  return (
    <section aria-label="Controls" className="rounded-lg border border-border/40 bg-muted/20 p-2" data-testid="builder-controls">
      <h3 className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        <Gamepad2 className="h-3 w-3" aria-hidden="true" /> Controls
      </h3>
      {CONTROL_GROUPS.map((g) => {
        const shown = open === g.id;
        const Icon = shown ? ChevronUp : ChevronDown;
        return (
          <div key={g.id} className="border-t border-border/30 first-of-type:border-t-0">
            <button
              type="button"
              aria-expanded={shown}
              data-testid={`builder-controls-${g.id}`}
              onClick={() => setOpen(shown ? null : g.id)}
              className="flex min-h-9 w-full items-center justify-between text-left text-[12px] font-medium text-foreground"
            >
              {g.label}
              <Icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            </button>
            {shown && (
              <dl className="space-y-2 pb-2">
                {g.controls.map((c) => (
                  <div key={c.does} className="grid gap-x-3 gap-y-0.5 text-[11px] leading-snug sm:grid-cols-2">
                    <dt className="text-foreground">{c.does}</dt>
                    <dd className="flex flex-wrap items-center gap-1 text-muted-foreground">
                      {!mobile && c.keys?.map((k) => (
                        <kbd key={k} className="rounded border border-border/70 bg-background/60 px-1.5 font-sans text-[10px] text-foreground">{k}</kbd>
                      ))}
                      <span>{mobile ? c.touch : c.also}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        );
      })}
    </section>
  );
}
