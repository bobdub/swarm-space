# The unicycle

Status: **live** in the Brain world.

## For players

- **Make it.** Builder → **Tools** → **Unicycle**. The first one costs Wood, Stone and Fibre. After that it is
  yours on every device of your account and costs nothing to take.
- **Ride.** Taking it puts you on it. The same keys and joystick move you.
  - It is about a third faster than walking on flat ground, and coasts when you stop pedalling.
  - It goes where it points. Slow, it turns on the spot; fast, it leans and takes a wide curve.
  - Pull back to brake. Keep pulling and it rolls backwards.
  - Hills matter: it picks up speed going down and loses it going up.
  - Run and Jump work as on foot.
- **Get off** with the X button. It stays standing there; click or tap it and press **Ride** to go on. You have one
  unicycle: taking it from the builder brings the one you left, or a new one, free, if it is gone.
- **Villagers ride too.** One without a unicycle comes for any left standing, takes it and rides it wherever it goes on
  dry ground. It gets off to work, and leaves it at its side. So yours may be gone when you come back for it.
- Swimming, down a dug hole, on the Moon, the planets and The Raven you carry it by the seat. Sitting down or
  taking a boat's wheel or oars puts it aside until you get up.
- Your hands are on it while you ride, so get off to use a tool.
- Others in the room see you ride. Someone on an older release sees you on foot.

## For developers

| Piece | Where |
| --- | --- |
| Rolling, steering, slope and lean (pure) | `src/lib/brain/unicycle.ts` |
| The wheel under a body, stepped with it | `rollFor` and `setWheel` in `src/lib/brain/uqrcPhysics.ts` |
| Whether this player rides, told to the room | `src/lib/brain/riding.ts`, `riding` in the room presence |
| One unicycle a player | `src/lib/world/unicycleParking.ts` |
| A villager's | `src/components/brain/npc/NpcUnicycle.tsx`, the rider's pose in `npc/rig/pose.ts` (`ride`) |
| Drawing | `src/components/world/UnicycleModel.tsx`, under the rider in `RemoteAvatarBody.tsx` |

- **It has no speed of its own.** The rider is the same body in the same field, with a walker's push
  (`INTENT_COUPLING`) and mass. Only the loss to the ground differs (`ROLL_DRAG`), and the top speed comes out of
  that. Never set a unicycle speed.
- **The wheel is a constraint.** On the ground only the motion along the wheel is kept. The tightest turn at a speed
  is what gravity allows at the farthest lean, and the lean drawn is the one that balances the rider.
- With the pedals still, the field moves a rider no more than it moves a walker; only the slope does.
- Others' wheels turn by the ground they are seen to cover; nothing but `riding` is sent.
- A villager on its routine keeps to the shared walking pace on its wheel. Only on the way to a dropped tool is it faster.
