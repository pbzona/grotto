# Second Nature: patterns that make games feel good

Use this when building, reviewing or polishing a game. It covers input, movement, impact, camera, sound, combat, teaching, difficulty, rewards, interface and accessibility.

## How to work

1. Read the game first. Find the player controller, input handling, camera, damage code, audio and level data. Note the engine, the frame step and the genre.
2. Write down the feeling this game wants in one sentence. Skip any pattern that fights it.
3. Check each pattern below and mark it: present, partly present, missing or not suitable. Give the file and line as evidence.
4. Propose the 5 changes with the most effect on the actions players repeat most. Do Response, Forgiveness and Movement before effects. Agree the list with the person before a large change.
5. Build one pattern at a time. Put every number in one tuning file with units in its name, for example coyoteTimeMs. Add an on/off switch for each pattern.
6. Work in seconds, not frames. Multiply by the frame step where needed and check at 30, 60 and 144 fps.
7. Test timing rules with code: just inside the window, just outside it, after death, after pause, and with the button already released.
8. Tell the person what to try with their hands and which number to change if it feels wrong. You cannot feel the game. They can.

Rules: do not change level sizes and jump size in the same step. Do not add effects to hide a slow response. Give shake, flash and vibration a setting that goes to zero. Never use hidden help in ranked play or hide odds where money is involved. The numbers are starting points, not laws.

## Forgiveness
Judge what the player meant, not the exact frame they pressed.

### Coyote time
Feels like: You can still jump for a moment after running off a ledge, so a slightly late press counts.
Build: Keep a timer that refills while grounded and counts down in the air. Allow a ground jump while it is above zero. Set it to zero the instant a jump starts, or players get a free double jump.
Start with: 80 to 120 ms (5 to 7 frames at 60 fps)
Take care: Never refill it from walls or ceilings, and do not start it when the player left the ground by jumping.
Effort: minutes

### Jump buffering
Feels like: Pressing jump just before landing still jumps, on the first possible frame.
Build: Store the time of the last jump press. On landing, if the press is recent enough, jump and clear it. If the button is already released, apply the short-hop cut straight away.
Start with: 80 to 130 ms
Take care: Clear the buffer on death, on pause and in cutscenes, or the character jumps by itself afterwards.
Effort: minutes

### Action buffering
Feels like: Attacks, dashes and reloads pressed during another move come out the moment they are allowed.
Build: Keep one queued action with a timestamp. When the current move reaches its cancel window, run the queued action if it has not expired. The newest press replaces the older one.
Start with: 100 to 250 ms, longer for slow weapons
Take care: Too long a window feels like the character is acting on old orders.
Effort: an afternoon

### Head corner correction
Feels like: Clipping the edge of a ceiling block slides you around it instead of killing the jump.
Build: When an upward move is blocked, test small sideways offsets. If one is clear, shift the player there and keep the upward speed.
Start with: 3 to 5 px at 16 px tiles, about a quarter of the body width
Take care: Do it only while rising. Skip it when the player is steering into the block.
Effort: an afternoon

### Ledge catch for dashes
Feels like: A dash that hits the lip of a platform pops you on top.
Build: When a horizontal move is blocked, test small upward offsets. If the space above the lip is clear, lift the player and carry on.
Start with: Up to a quarter of the body height
Take care: Do not use it on walls the player is meant to cling to.
Effort: an afternoon

### Generous wall-jump reach
Feels like: You can wall jump when you are near the wall, not only touching it.
Build: Probe for walls a few pixels to each side when jump is pressed. Keep a short wall version of coyote time after leaving the wall.
Start with: 2 to 5 px of reach, 80 ms of grace
Take care: If walls on both sides qualify, pick the one the player is facing away from.
Effort: minutes

### Stored platform speed
Feels like: Jumping off a moving platform keeps its speed, even just after it stops.
Build: Remember the platform velocity for a few frames. Add it to the jump velocity when the player leaves.
Start with: Keep it for 5 to 8 frames
Take care: Cap the total, or stacked platforms will launch players out of the level.
Effort: an afternoon

### Small hurtbox, large pickup box
Feels like: Near misses miss you, and near pickups reach you.
Build: Make the player hurtbox smaller than the drawing, enemy hit areas slightly larger than theirs, and collectable triggers larger still.
Start with: Hurtbox 60 to 80% of the sprite, pickups 130 to 200%
Take care: Weak points and enemy attacks should still match what is drawn, or hits look false.
Effort: minutes

### Mercy invincibility
Feels like: After a hit you get a moment to recover instead of losing everything at once.
Build: Ignore damage for a short time after a hit and show it with a blink or tint. Let movement continue.
Start with: 0.5 to 1.5 s
Take care: Decide whether it lets players run through hazards on purpose. If not, keep it short.
Effort: minutes

### Input leniency for special moves
Feels like: Roughly the right motion gives the right move.
Build: Accept a sequence if its key directions appear in order within a time window. Allow skipped diagonals and extra inputs between them.
Start with: 8 to 12 frames between directions
Take care: When two moves overlap, give priority to the harder one.
Effort: a real system

### Turn grace on grids
Feels like: Pressing a turn slightly early in a corridor still takes the corner.
Build: Hold the wanted direction and test it at each cell centre. Let the character cut the corner by a few pixels.
Start with: Accept the turn within a third of a cell
Take care: Drop the wish when the player presses a new direction.
Effort: minutes

### Lock delay
Feels like: A piece that has landed can still slide for a moment.
Build: Start a timer when the piece touches down. Moving or rotating resets it, up to a limit.
Start with: 500 ms, about 15 resets
Take care: Without a limit on resets, players can stall forever.
Effort: an afternoon

## Movement
Moving should be fun in an empty room, before any level exists.

### Jump from height and time, not gravity
Feels like: You tune the jump you want and the maths follows.
Build: Choose the height h and the time to the top t. Then gravity = 2h / t² and launch speed = 2h / t. Expose h and t to designers.
Start with: Height 2.5 to 4 character heights, 0.30 to 0.45 s to the top
Take care: Recalculate when you change either one. Hand-edited gravity drifts away from your level sizes.
Effort: minutes

### Variable jump height
Feels like: A tap hops and a hold leaps, so one button has range.
Build: When jump is released while still rising, multiply upward speed by a cut factor, or use higher gravity while the button is up.
Start with: Cut to 40 to 50% of upward speed
Take care: Guarantee a minimum hop, or fast taps feel ignored.
Effort: minutes

### Faster fall than rise
Feels like: Jumps feel weighty and precise, not floaty.
Build: Multiply gravity while moving down. Cap the fall speed.
Start with: 1.5 to 2.2 times gravity when falling, with a fall cap
Take care: Floaty is right for some games. Decide it, do not inherit it from engine defaults.
Effort: minutes

### Hang time at the top
Feels like: A beat of extra air at the peak lets you choose where to land.
Build: While vertical speed is near zero and jump is held, scale gravity down.
Start with: Half gravity while under 15% of launch speed
Take care: Only when the button is held, so short hops stay crisp.
Effort: minutes

### Quick start, quicker stop
Feels like: The character reacts at once but still has weight.
Build: Move speed towards its target with separate rates for speeding up, slowing down and turning round. Make turning the fastest.
Start with: 0.05 to 0.12 s to full speed, 0.04 to 0.08 s to stop, turning at twice the rate
Take care: Ice and heavy vehicles break this on purpose. Everything else should not feel like ice.
Effort: minutes

### Air control
Feels like: You can correct a jump you have already made.
Build: Use a share of ground acceleration in the air. Do not apply ground friction there.
Start with: 60 to 100% of ground control
Take care: Low air control is a valid style if levels and enemies are built around it.
Effort: minutes

### Speed that carries over
Feels like: Speed you earned stays with you through jumps, slopes and landings.
Build: Keep speed above the run cap and let it decay slowly instead of clamping it. Turn slope descent into speed.
Start with: Decay extra speed over 0.5 to 1.5 s
Take care: Test every level at the highest speed a skilled player can reach.
Effort: an afternoon

### A burst move
Feels like: A dash, roll or slide gives an instant answer to danger.
Build: Set a fixed speed for a fixed time, ignore gravity, then hand back control with some speed left. Refill on the ground.
Start with: 0.12 to 0.2 s, 3 to 4 times run speed, 40 to 60 ms of freeze or wind-up at most
Take care: A long cooldown makes players wait instead of play.
Effort: an afternoon

### Early exits
Feels like: You can cut the end of one move with the start of another.
Build: Mark each animation with startup, active and recovery parts. Let recovery be cancelled by movement, dash or jump.
Start with: Open the cancel window right after the active frames
Take care: Leave a few heavy moves uncancellable so commitment means something.
Effort: an afternoon

### Snap to slopes and steps
Feels like: Running down a hill does not turn into a string of tiny falls.
Build: When grounded last frame and not jumping, probe down and stick to the ground. Step up small ledges automatically.
Start with: Step up to 25% of body height
Take care: Release the snap on jumps and at ramps meant to launch the player.
Effort: an afternoon

### Moves that chain
Feels like: Skills link into a flow that you invent yourself.
Build: Let the end state of each move be a good start state for another. Reward landing one out of the last.
Start with: Aim for every move to link into at least two others
Take care: Check for one chain that beats everything else, and give it a cost.
Effort: a real system

### Distinct surfaces
Feels like: Ground, ice, mud and water feel different in the hands.
Build: Give each surface its own acceleration, friction, sound and particles. Change them all together.
Start with: Change friction by at least a factor of two, or players will not notice
Take care: Use slippery ground sparingly. It takes control away.
Effort: an afternoon

## Response
The gap between thumb and screen is where trust is won or lost.

### Answer on the next frame
Feels like: The game feels like part of your hand.
Build: Read input at the start of the frame, apply it in the same frame, and draw something changed at once: pose, dust, sound.
Start with: Under 100 ms from press to visible change, under 50 ms for action games
Take care: Measure with a phone camera at 240 fps. Guessing is unreliable.
Effort: an afternoon

### Fixed-step simulation
Feels like: The jump is the same height on every machine.
Build: Run physics in fixed steps with an accumulator. Draw between steps with interpolation.
Start with: 60 steps a second, 120 for very fast games
Take care: Cap the catch-up steps, or one slow frame causes a spiral of slow frames.
Effort: an afternoon

### Steady frames over pretty frames
Feels like: Timing you learned yesterday still works today.
Build: Set a frame budget and keep to it. Cut effects before you cut frame rate. Watch the slowest 1% of frames, not the average.
Start with: 16.7 ms a frame at 60 fps
Take care: A steady 30 beats a rate that jumps between 40 and 60.
Effort: a real system

### Anticipate on enemies, not on the player
Feels like: Your moves start now. Theirs give you warning.
Build: Put wind-up frames on enemy attacks. For the player, start the effect at once and put the weight in the follow-through.
Start with: Player startup 0 to 5 frames, enemy startup 20 or more
Take care: If a player move must be slow, show and sound the wind-up from frame one.
Effort: minutes

### Never eat an input
Feels like: Every press gets an answer, even if the answer is no.
Build: If an action is not possible, play a short refusal: a click, a shake of the icon, an empty-gun sound.
Start with: Under 100 ms, quiet
Take care: Vary or limit it so mashing does not become noise.
Effort: minutes

### Shaped stick response
Feels like: Small tilts are precise and big tilts are fast.
Build: Use a round dead zone on the whole stick, rescale the rest from 0 to 1, then apply a curve.
Start with: Dead zone 0.15 to 0.25, curve power 1.5 to 2
Take care: Dead zones per axis make diagonals sticky.
Effort: minutes

### Newest direction wins
Feels like: Rolling from left to right never leaves you standing still.
Build: When opposite keys are both down, follow the most recent press. Go back to the first if the second is released.
Start with: No delay
Take care: Some competitive games restrict this. Check the rules for your scene.
Effort: minutes

### Hold to repeat
Feels like: Holding a direction moves once, pauses, then runs.
Build: Move on press. Wait, then repeat quickly. Use the same rule in menus.
Start with: 170 ms delay, then every 50 ms
Take care: Let expert players tune both numbers.
Effort: minutes

### Late sampling for aim
Feels like: Looking around feels direct.
Build: Apply mouse look as late as possible before drawing. Never smooth mouse input by default.
Start with: No smoothing, no acceleration by default
Take care: Frame-rate dependent sensitivity is a common bug. Mouse movement must not be multiplied by delta time.
Effort: an afternoon

### Few verbs, deep use
Feels like: You learn the controls in a minute and explore them for years.
Build: List every action. Merge or cut until each button has one clear job, then make each action useful in several ways.
Start with: 2 to 4 core verbs
Take care: Context-sensitive buttons save space but cause wrong actions when contexts overlap.
Effort: a real system

## Impact
Make every contact say how hard it was.

### Hit stop
Feels like: Both fighters freeze for an instant and the blow feels solid.
Build: On contact, pause attacker and target. Keep particles, camera and sound running. Scale the length with damage.
Start with: Light 2 to 4 frames, medium 5 to 8, heavy 9 to 14 at 60 fps
Take care: For fast weapons that hit many times a second, keep it at 1 to 2 frames or drop it.
Effort: minutes

### Trauma-based screen shake
Feels like: The camera kicks for big events and calms down fast.
Build: Keep a trauma value from 0 to 1. Events add to it and it drains over time. Offset the camera by trauma squared times smooth noise, with a little rotation.
Start with: Add 0.2 to 0.5 an event, drain 1 to 2 a second, up to 2% of screen width and 1 to 2 degrees
Take care: Offer a slider down to zero. Shake makes some players ill.
Effort: minutes

### Hit flash
Feels like: You see exactly what you hit.
Build: Draw the target in solid white or a bright tint for a few frames.
Start with: 2 to 5 frames
Take care: Keep it to the object. Full-screen flashes can trigger seizures.
Effort: minutes

### Knockback and recoil
Feels like: Force goes somewhere.
Build: Push the target away from the blow with speed that decays quickly. Push the shooter back a little too.
Start with: Target slides 0.5 to 1 body width in 0.15 s, shooter 1 to 3 px
Take care: Do not let recoil push players off ledges unless that is the point.
Effort: minutes

### Directional particles
Feels like: Sparks and dust show where the force went.
Build: Emit from the contact point, mostly along the direction of the hit. Start fast, slow down hard, shrink to nothing.
Start with: 6 to 20 particles, 0.2 to 0.5 s
Take care: If particles hide the next threat, use fewer or draw them behind the characters.
Effort: minutes

### Muzzle flash and big bullets
Feels like: Shots feel strong and easy to follow.
Build: Make the first frame of a shot a large bright shape. Draw bullets bigger than realism suggests. Move the gun back and return it.
Start with: 1 to 2 frames of flash, bullets 1.5 to 2 times larger than feels right on paper
Take care: Enemy bullets need a different colour from yours.
Effort: minutes

### Slow motion on the decisive moment
Feels like: The game stops to admire what you did.
Build: Drop time scale on a final kill, a perfect dodge or a last goal, then ease back. Lower the pitch of the sound with it.
Start with: 20 to 40% speed for 0.3 to 0.8 s
Take care: Save it for rare moments. It wears out fast.
Effort: minutes

### Marks that stay
Feels like: The room shows the fight you just had.
Build: Leave debris, scorch marks, shells and fallen enemies. Draw them into a background layer so they cost almost nothing.
Start with: Keep the last 200 or more, fade the oldest
Take care: Lower their contrast so they never look like threats.
Effort: an afternoon

### Deaths worth more than hits
Feels like: The last hit is clearly the last one.
Build: Give a kill its own sound, a longer freeze, more particles and a stronger push than a normal hit.
Start with: Twice the hit stop of a normal hit
Take care: Keep it short enough not to interrupt the next attack.
Effort: minutes

### Layered effects on one event
Feels like: One event is answered by eye, ear and hand together.
Build: For each main action, list what happens in motion, light, sound, camera and vibration. Start them on the same frame.
Start with: 3 to 5 layers for main actions, 1 for minor ones
Take care: Rank your events first. If everything is loud, nothing is.
Effort: an afternoon

## Animation
Simple shapes that move well beat detailed art that does not.

### Squash and stretch
Feels like: A plain box starts to feel alive.
Build: Scale the drawing, not the collision box. Stretch on take-off and squash on landing. Keep the area roughly constant. Return with a spring.
Start with: Up to 20 to 30%, back in 0.1 to 0.2 s
Take care: Scale from the feet, or the character sinks into the floor.
Effort: minutes

### Follow-through
Feels like: Hair, capes and tails finish the movement after the body stops.
Build: Make a short chain of points. Each one lags towards the one before it, with a little gravity.
Start with: 3 to 6 points, 20 to 40% catch-up a frame
Take care: Reset the chain on teleport and respawn.
Effort: an afternoon

### Ease everything
Feels like: Things arrive like objects, not like numbers changing.
Build: Replace linear movement with a curve. Ease out for things arriving, ease in for things leaving, a slight overshoot for celebration.
Start with: 150 to 300 ms
Take care: Do not ease the player's core movement so far that it feels late.
Effort: minutes

### Lean and tilt
Feels like: Speed shows in the body.
Build: Rotate the character slightly towards its acceleration.
Start with: 3 to 10 degrees
Take care: Ease back to upright, never snap.
Effort: minutes

### Strong key poses
Feels like: You can read the action in one frame.
Build: Draw the important pose first and hold it longest. Skip in-betweens on attacks.
Start with: Hold the contact pose for 3 to 6 frames
Take care: Test the poses as solid black shapes.
Effort: an afternoon

### Idle life
Feels like: The character seems to exist without you.
Build: Add a breathing loop. After a while, add a small joke or a glance around.
Start with: Breathing always, extra idle after 5 to 10 s
Take care: Cancel it instantly on any input.
Effort: minutes

### Eyes that notice
Feels like: Looking at something tells you it matters.
Build: Turn the head or eyes towards nearby items, enemies and exits.
Start with: Within 3 to 6 body lengths
Take care: Limit neck angles, and pick one target at a time.
Effort: an afternoon

### Landings and turns that cost dust
Feels like: The ground answers your feet.
Build: Puff dust on take-off, landing, hard turns and dash starts. Scale it with fall speed.
Start with: 3 to 8 particles, 0.3 s
Take care: Match the surface: splash, snow, leaves.
Effort: minutes

### Movement in the still parts
Feels like: The world breathes.
Build: Sway the grass, drift the clouds, flicker the lamps. Let plants bend as the player passes.
Start with: Slow, low contrast, out of step with each other
Take care: Background motion must never compete with threats.
Effort: an afternoon

## Camera
The best camera is one nobody mentions.

### Look ahead
Feels like: You see more of where you are going than where you have been.
Build: Offset the target in the direction the player faces or moves. Change sides slowly.
Start with: 10 to 20% of screen width, shift over 0.5 to 1 s
Take care: Wait before switching sides, or quick turns make players sick.
Effort: minutes

### Dead zone
Feels like: Small steps do not move the world.
Build: Let the player move freely inside a box. Move the camera only when they push its edge.
Start with: 15 to 25% of the screen in each direction
Take care: Combine with look ahead, or the player ends up at the edge of the view.
Effort: minutes

### Platform snap
Feels like: Jumping does not bob the whole screen.
Build: Follow the vertical position only when the player lands, or leaves the safe band.
Start with: Ease to the new height in 0.2 to 0.4 s
Take care: Follow at once when the player falls fast.
Effort: an afternoon

### Frame-rate-safe smoothing
Feels like: The camera glides the same way on every machine.
Build: Use 1 - exp(-k * dt) as the blend factor, or a critically damped spring. Never use a bare lerp with a fixed number.
Start with: k of 5 to 12
Take care: Update the camera after the player moves, or the player jitters.
Effort: minutes

### Frame the threat
Feels like: Everything that can hurt you is in view.
Build: Move the camera target towards the weighted middle of the player and important enemies. Zoom out to fit.
Start with: Player weighs at least 60%
Take care: Limit the zoom so the player never gets tiny.
Effort: an afternoon

### Camera zones
Feels like: Each room is composed on purpose.
Build: Place invisible areas that set bounds, zoom and offset. Blend between them.
Start with: 0.4 to 0.8 s blend
Take care: Never blend during a hard jump.
Effort: an afternoon

### Reveal shots
Feels like: You see the goal before you walk towards it.
Build: On entering a space, ease the camera to the point of interest, hold, and return. Or place the entrance so the view does it for you.
Start with: 1.5 to 3 s, skippable
Take care: Play it once, not on every retry.
Effort: an afternoon

### Speed changes the lens
Feels like: Fast feels fast.
Build: Widen the field of view with speed. Pull the camera back slightly on boosts and add streaks at the edges.
Start with: Up to 10 to 15 degrees wider
Take care: Let players switch it off. Changing the lens causes motion sickness for some.
Effort: minutes

## Sound
Half the feel, often built in the last week.

### A sound for every verb
Feels like: Actions feel real because you hear them.
Build: Give jump, land, hit, pick up, refuse and confirm their own short sounds with an instant start.
Start with: No silence at the start of the file. Under 200 ms for frequent actions
Take care: Check the sound against the first moving frame. Late sound feels like lag.
Effort: minutes

### Small random changes
Feels like: The hundredth footstep does not sound like a machine.
Build: Vary pitch and volume a little each time. Rotate through several versions and never repeat the last one.
Start with: Pitch plus or minus 5 to 10%, 3 to 5 versions
Take care: Keep signature sounds, such as a level-up, exactly the same.
Effort: minutes

### Rising pitch for streaks
Feels like: Each pickup makes you want the next.
Build: Raise the pitch by one step of a scale for each item collected quickly. Reset after a pause.
Start with: One scale step each, reset after 0.5 to 1 s
Take care: Cap it at about an octave and a half.
Effort: minutes

### Music that follows the action
Feels like: The score seems to know what you are doing.
Build: Export the music as layers of equal length. Fade layers in and out with danger, speed or place.
Start with: Change on the next bar, fade over 0.5 to 2 s
Take care: Fading in the middle of a phrase sounds like a mistake.
Effort: an afternoon

### Duck the mix
Feels like: Important sounds cut through.
Build: Lower the music briefly when a major sound plays. Limit how many copies of one sound can play at once.
Start with: Drop 3 to 6 dB for 0.2 to 0.5 s
Take care: Fast ducking sounds like pumping. Release it slowly.
Effort: an afternoon

### Play by ear
Feels like: You know what is coming before you see it.
Build: Give each enemy and danger its own sound, played before the attack.
Start with: At least 0.5 s of warning
Take care: Always back it with a visual cue for players who cannot hear it.
Effort: an afternoon

### Silence before the storm
Feels like: Quiet makes the next thing bigger.
Build: Cut music and ambience just before a boss, a reveal or a heavy hit.
Start with: 0.3 to 2 s
Take care: Do not follow it with nothing, unless the joke is the nothing.
Effort: minutes

### In key and in time
Feels like: Actions feel like part of the song.
Build: Tune pickup and hit sounds to the key of the music. In rhythm-led games, delay them to the next small beat.
Start with: Snap to the nearest sixteenth note, under 80 ms of delay
Take care: Delay only the sound, never the action.
Effort: an afternoon

### Meaningful vibration
Feels like: You feel the kind of event, not a buzz.
Build: Give a sharp short pulse for hits, a low rumble for engines, a double tick for reloads. Scale it with strength.
Start with: 20 to 60 ms for clicks, 100 to 250 ms for impacts
Take care: Provide an off switch. Constant rumble goes numb.
Effort: minutes

## Fair fights
Players remember how a fight felt. Quiet help is allowed to shape that.

### Readable telegraphs
Feels like: When you get hit, you know what you should have done.
Build: Give each attack a unique wind-up pose, sound and colour. Hold the pose, then strike quickly.
Start with: 350 to 800 ms of warning. Human visual reaction alone takes about 250 ms
Take care: Vary the timing between attacks, but keep each attack true to itself.
Effort: an afternoon

### The first shot misses
Feels like: An ambush startles you instead of killing you.
Build: Make an enemy's first shot at an unaware player miss, or force near misses with visible tracers.
Start with: First 1 or 2 shots, or the first 0.5 s
Take care: Hide it well. Miss close, and miss on the side the player can see.
Effort: minutes

### The generous last sliver
Feels like: You survive with almost nothing, far more often than chance allows.
Build: Make the bottom of the health bar stand for more health than it shows, or stop one hit from killing a healthy player.
Start with: The last 15% of the bar can hold 30% of the health
Take care: Leave it out of competitive modes, where players expect exact numbers.
Effort: minutes

### Attack tokens
Feels like: Ten enemies surround you, but they take turns.
Build: Hand out a limited number of permits to attack. Others circle, taunt or reposition. Give fewer permits when the player is hurt.
Start with: 1 or 2 melee, 1 or 2 ranged at once
Take care: Waiting enemies need something believable to do.
Effort: an afternoon

### No attacks from off screen
Feels like: Every hit you take came from something you could see.
Build: Make enemies outside the view hold fire, slow down or miss. Mark the direction of incoming threats.
Start with: Wait until 0.5 s after they enter the view
Take care: Loosen it on high difficulties, with clear audio cues.
Effort: minutes

### Aim help
Feels like: Your shots go where you meant them to.
Build: Slow the crosshair near targets, bend bullets slightly towards near misses and follow a strafing target a little.
Start with: Slow to 50 to 70% within a small cone, bend by 1 to 3 degrees
Take care: For sticks and touch, not for the mouse. Tell players it exists and let them turn it off.
Effort: an afternoon

### Attack magnetism
Feels like: Your punch reaches the enemy you were looking at.
Build: When an attack starts, pick a target near the stick direction. Turn and slide towards it during the wind-up.
Start with: Up to 1.5 body lengths, 30 to 60 degree cone
Take care: Never slide players off ledges or into hazards.
Effort: an afternoon

### Luck that feels lucky
Feels like: A 90% chance feels like 90%.
Build: Raise the chance a little after each failure, or draw from a shuffled bag. Alternatively, average two rolls against the shown number.
Start with: Guarantee a hit by about 3 times the expected wait
Take care: Never hide odds where real money is involved. Many regions regulate that.
Effort: minutes

### Adaptive pressure
Feels like: The game eases off when you struggle, and you never notice.
Build: Track recent deaths, health and accuracy. Adjust drops, enemy accuracy or numbers within narrow limits.
Start with: Up to plus or minus 20%, change between encounters
Take care: If players can see it, they will game it or feel insulted.
Effort: a real system

### Risk pays
Feels like: The brave move is also the healing move.
Build: Put health, ammo or meter behind close-range actions, parries and perfect dodges.
Start with: A close finish should pay for the damage taken getting there
Take care: Offer a slow safe route too, so weaker players are not stuck.
Effort: an afternoon

### Enemies that ask different questions
Feels like: Every mix of foes is a new puzzle.
Build: Give each enemy one job: pressure, block, snipe, flush out. Combine two or three jobs per fight.
Start with: 4 to 7 strong types beat 20 similar ones
Take care: If two enemies have the same answer, cut one.
Effort: a real system

### Rubber banding with taste
Feels like: Races stay close to the end.
Build: Adjust rival speed by distance, within limits. Give stronger items to those behind.
Start with: Up to plus or minus 5 to 8% speed
Take care: Players spot it when leads vanish. Ease it off near the finish.
Effort: an afternoon

## Teaching
The level is the manual.

### Teach by placement
Feels like: You learn without reading a word.
Build: Put the player where the only sensible action is the one you want to teach. Remove other options until it is done.
Start with: One new idea at a time
Take care: Watch someone new play it in silence. If you want to speak, the level needs work.
Effort: a real system

### Safe, then risky, then mixed
Feels like: Each idea grows up before it leaves.
Build: Introduce the idea with no danger, repeat it with danger, twist it, then combine it with an older idea.
Start with: 4 steps over 2 to 5 minutes
Take care: Do not test before you teach.
Effort: an afternoon

### Show before you do
Feels like: You see an idea work before you need it.
Build: Let an enemy, animal or moving object demonstrate the mechanic in view.
Start with: Once, in the main path
Take care: Keep the demonstration looping until the player has seen it.
Effort: an afternoon

### A trail of breadcrumbs
Feels like: You feel clever for going the right way.
Build: Lead with coins, light, contrast and lines in the scenery. Put the brightest thing at the goal.
Start with: One clear pull in each view
Take care: Reward leaving the trail as well.
Effort: minutes

### Landmarks
Feels like: You always know roughly where you are.
Build: Place one tall or unusual shape per area, visible from most of it. Give each area its own colour and sound.
Start with: One per area, visible from 70% of it
Take care: If every landmark is grand, none of them is.
Effort: an afternoon

### Consistent rules
Feels like: If it worked once, it works everywhere.
Build: Fix the look of anything climbable, breakable or deadly. Never reuse that look for decoration.
Start with: Zero exceptions
Take care: Crude paint can break the mood. Use shape and light first.
Effort: an afternoon

### Late hints
Feels like: Help comes only when you want it.
Build: Watch for repeated failure or long stillness. Offer a nudge, then a clearer one.
Start with: After 3 failures or 60 to 90 s stuck
Take care: Let players turn hints off for good.
Effort: an afternoon

### Lock and key, then return
Feels like: An old wall becomes a new door.
Build: Show an obstacle early, give the tool later and place the obstacle on the way back.
Start with: Show each lock at least once before its key
Take care: Mark seen locks on the map, or players forget them.
Effort: a real system

### Shortcuts that fold the map
Feels like: A long struggle ends with a door back home.
Build: Loop each area to its start and unlock the loop from the far side.
Start with: One for each 10 to 15 minutes of new ground
Take care: Let the player see the start before the door opens, so they enjoy the moment.
Effort: a real system

### Room to play
Feels like: There is a safe place to just try things.
Build: Build a small space with no enemies where every move has a use.
Start with: First thing after start, or the hub
Take care: Never lock players in it.
Effort: an afternoon

## Mastery
Muscle memory needs honest rules, quick retries and room to improve.

### Same input, same result
Feels like: Your hands can learn, because the game does not change.
Build: Keep core moves free of randomness. The same press from the same state gives the same arc, every time.
Start with: Zero variation in player movement
Take care: Physics engines often break this. Write a custom controller for the player.
Effort: an afternoon

### Instant retry
Feels like: You are trying again before you have time to be annoyed.
Build: Reset in place without loading. Keep the music playing. Accept input at once.
Start with: Under 1 s from failure to control
Take care: Skip death speeches after the first time.
Effort: minutes

### Close checkpoints
Feels like: You practise the hard part, not the walk to it.
Build: Save just before each challenge, after any story or slow section.
Start with: 20 to 60 s of play between them
Take care: If resources carry over, make sure nobody can save in a hopeless state.
Effort: minutes

### Rhythm in the layout
Feels like: The level has a beat you can feel.
Build: Space obstacles so that a player at full speed presses in an even rhythm. Break the beat on purpose.
Start with: Presses 0.4 to 0.8 s apart, 4 to 8 in a phrase
Take care: Playtest at full speed as well as with caution.
Effort: a real system

### Measure levels in moves
Feels like: Every gap looks exactly as hard as it is.
Build: Set tile and gap sizes from your jump metrics. Define easy, normal and hard gaps, and never use lengths that are just impossible.
Start with: Easy 60%, normal 75%, hard 90% of the maximum jump
Take care: Fix the character first. Changing the jump later breaks every level.
Effort: an afternoon

### Simple to do, hard to do perfectly
Feels like: Beginners pass and experts shine at the same moment.
Build: Accept a wide window for success and reward a narrow one inside it.
Start with: Success 200 ms, perfect 50 ms
Take care: Never make the perfect window necessary to finish the game.
Effort: an afternoon

### Optional harder path
Feels like: You choose how brave to be.
Build: Place a visible extra reward on a riskier line beside the main one.
Start with: One every 30 to 60 s
Take care: Do not lock power needed for the main path behind it.
Effort: an afternoon

### Tension and release
Feels like: Hard parts are followed by a breath.
Build: Plan intensity over time. After each peak, give a calm stretch with rewards or a view.
Start with: 2 to 4 min up, 30 to 60 s down
Take care: Two peaks in a row feel like a wall.
Effort: an afternoon

### See yourself improve
Feels like: You can tell you are better than last week.
Build: Show best times, ghosts, ranks or attempts. Bring back an early enemy later in groups.
Start with: Compare with the player's own best first
Take care: Global rankings discourage most players. Show friends or nearby scores.
Effort: an afternoon

### Loss you can win back
Feels like: A mistake starts a small rescue mission.
Build: Drop some of what was lost where it happened and let the player reach it.
Start with: Recover 50 to 100% within one try or a few seconds
Take care: A second loss that wipes everything should be rare, or clearly part of the deal.
Effort: minutes

### Say why you failed
Feels like: Failure feels like information.
Build: Show what hit you, from where. Pause for a moment on the cause.
Start with: 0.3 to 0.6 s, skippable
Take care: Never mock players who are already stuck.
Effort: minutes

## Reward
Give people a reason to say "one more go", and never a trap.

### Nested goals
Feels like: You always have something nearly finished.
Build: Run short, medium and long goals together. Finishing one should reveal progress on the next.
Start with: Seconds, minutes and hours
Take care: Overlap them, but leave a natural place to stop. Respect the player's evening.
Effort: a real system

### Pickups that fly to you
Feels like: Collecting feels generous.
Build: When the player is near, accelerate items towards them. Play a small burst and a rising note on arrival.
Start with: Radius 1.5 to 3 body widths, arrive within 0.3 s
Take care: Leave out items the player might want to avoid.
Effort: minutes

### Count it up
Feels like: You watch the reward arrive.
Build: Roll numbers up with ticks of sound. Send icons to the counter and bump it on arrival.
Start with: 0.4 to 1 s, skippable
Take care: The real total must update at once, even while the display is catching up.
Effort: minutes

### Fanfare in proportion
Feels like: A big moment is clearly bigger than a small one.
Build: Define three sizes of celebration. Give the top one its own music, pose and pause.
Start with: Small under 0.3 s, medium 1 s, large 3 to 5 s
Take care: Shorten repeats after the first few times.
Effort: minutes

### Surprise on top of the expected
Feels like: You got what you came for, and then a bit more.
Build: Keep the core reward dependable. Add a small random extra now and then.
Start with: Extra 5 to 15% of the time
Take care: Do not tie random rewards to payments. Avoid it in games for children.
Effort: an afternoon

### Secrets that pay for curiosity
Feels like: The odd-looking wall really was odd.
Build: Put something behind each place a curious player would try: behind the waterfall, above the screen, past the exit.
Start with: One or two in each level, each with a faint clue
Take care: An empty dead end teaches players to stop looking.
Effort: an afternoon

### Powers that change what you do
Feels like: An upgrade is a new toy, not a bigger number.
Build: Prefer upgrades that add a verb or alter a rule. Show the difference within seconds of getting it.
Start with: At least half of all upgrades
Take care: Re-test old levels with new powers. Broken in a fun way is often fine.
Effort: a real system

### Moments of excess power
Feels like: For a while, you are unstoppable.
Build: Give a short, loud period of dominance with its own music, then take it back.
Start with: 8 to 15 s
Take care: Warn clearly before it ends.
Effort: an afternoon

### Choices with a cost
Feels like: You think about your build in the shower.
Build: Offer two or three good options that cannot all be taken. Make each suit a different plan.
Start with: Pick 1 of 3
Take care: If one option is chosen 80% of the time, it is not a choice.
Effort: an afternoon

### Visible growth
Feels like: The world shows how far you have come.
Build: Change the base, the character or the map as progress is made. Let players look back at the start.
Start with: A visible change every session
Take care: Do not make neglect destroy it. That turns play into a chore.
Effort: an afternoon

### End on a high
Feels like: Players remember the peak and the ending.
Build: Finish levels and sessions with a strong, winnable moment and a clean stop.
Start with: The last 10% gets extra care
Take care: Avoid ending a session on a timer or a sales pitch.
Effort: an afternoon

## Interface
Take away everything between wanting to play and playing.

### Playing within seconds
Feels like: The game starts before the mood passes.
Build: Skip logos after the first run. Put Continue first and load the last save in the background.
Start with: Under 10 s from launch to control, one press to continue
Take care: Allow players to reach settings before the first scene. Some need them to play at all.
Effort: an afternoon

### The bar that drains twice
Feels like: You see how much that hit cost.
Build: Drop the health bar at once and leave a paler section behind it. Drain that after a pause.
Start with: Wait 0.3 to 0.5 s, drain over 0.3 s
Take care: Restart the pause on each new hit so a combo shows as one chunk.
Effort: minutes

### State shown on the character
Feels like: You never look away from the action.
Build: Show ammo, charge, danger and cooldown near or on the character: glow, posture, colour, sound.
Start with: Anything checked more than once every 10 s
Take care: Keep a plain display as an option.
Effort: an afternoon

### Silhouettes first
Feels like: You know what it is from its outline.
Build: Design characters and items as solid shapes. Give each class of object its own shape family.
Start with: Recognised at thumbnail size in half a second
Take care: Check with a greyscale screenshot.
Effort: an afternoon

### Contrast by importance
Feels like: Your eye lands on what matters.
Build: Give threats and the player the strongest colour and contrast. Push backgrounds paler and flatter.
Start with: 3 levels: play, support, scenery
Take care: Screenshot, blur, squint. The player should still stand out.
Effort: an afternoon

### Show the odds and the intent
Feels like: Losing feels like your decision.
Build: Show what an enemy will do and what your move will cause, before you commit.
Start with: Preview damage, range and order
Take care: Hide something, or planning becomes arithmetic.
Effort: an afternoon

### Undo where it is kind
Feels like: You experiment, because mistakes are cheap.
Build: Store each state in puzzle and tactics games. Offer step back and restart on their own buttons.
Start with: Unlimited in puzzles, limited in tactics
Take care: Block it after hidden information is revealed.
Effort: an afternoon

### Menus with feel
Feels like: Even the pause screen is nice to touch.
Build: Give focus, confirm and back their own movement and sound. Remember the last position. Accept input during transitions.
Start with: Under 150 ms for transitions
Take care: Style must not slow down people who know where they are going.
Effort: minutes

### Safe to leave
Feels like: You can stop at any time without losing anything.
Build: Save automatically, pause anywhere, and offer a one-line reminder of the goal on return.
Start with: Save at least every 1 to 2 min
Take care: Write the new save before removing the old one, so a crash cannot destroy both.
Effort: an afternoon

### Skip, speed up, turn off
Feels like: The tenth viewing is as painless as the first.
Build: Let players skip scenes, speed up text and shorten repeated animations.
Start with: Hold for 0.5 s to skip
Take care: Offer a recap for people who skipped by accident.
Effort: minutes

## Everyone can play
Comfort options are good feel for people the defaults forgot.

### Remap every control
Feels like: The game fits your hands.
Build: Read actions, not keys. Let players rebind everything on every device, and show the right button icons.
Start with: All actions, including menus
Take care: Warn on conflicts instead of refusing.
Effort: an afternoon

### Hold or toggle
Feels like: No action needs a tired hand.
Build: Offer hold, toggle or automatic for sprint, aim, crouch and repeated tapping.
Start with: A setting for each held action
Take care: Replace button mashing by default. It hurts some players.
Effort: minutes

### Never colour alone
Feels like: The game reads without colour.
Build: Add shape, pattern, icon or text to every colour code.
Start with: Every code has a second signal
Take care: Filters over the whole screen are not enough on their own.
Effort: minutes

### Reduce motion and flash
Feels like: More people can play for longer.
Build: Offer sliders for shake, flash, camera sway, lens changes and blur. Respect the system setting.
Start with: No more than 3 flashes a second, sliders down to 0%
Take care: Set the safe limit in the effect code, not in each effect.
Effort: minutes

### Assist options without shame
Feels like: Players set the challenge that suits them.
Build: Offer game speed, extra health, invincibility and skipping. Describe them neutrally and keep the rewards.
Start with: Speed from 50 to 100% in steps of 10
Take care: Never call it easy mode for babies, even as a joke.
Effort: an afternoon

### Captions for all sound
Feels like: You can follow the game with the sound off.
Build: Caption speech and important sounds. Give the speaker, the direction and a solid background.
Start with: At least 4% of screen height, two lines
Take care: Ask about captions on first launch.
Effort: an afternoon

### Readable from the sofa
Feels like: Nobody leans forward to read.
Build: Use large text and offer larger. Keep key information away from the screen edges.
Start with: 28 px or more at 1080p, scale up to 200%
Take care: Test on a small handheld screen as well as on a television.
Effort: minutes

## Making it good
Feel is found by playing, changing and playing again.

### Fun with grey boxes
Feels like: If it is fun ugly, it will be wonderful pretty.
Build: Build one room with plain shapes. Do not make art or levels until people play in it by choice.
Start with: 1 to 2 weeks, or the first day of a jam
Take care: Polish can hide a weak core for months. Test without effects from time to time.
Effort: an afternoon

### Live tuning
Feels like: You find the number while your hands are on it.
Build: Put every feel value in one file or panel and change it while the game runs. Save good sets by name.
Start with: Every number listed in this guide
Take care: Change one value at a time, and double it or halve it first. Tiny changes tell you nothing.
Effort: minutes

### Watch, do not explain
Feels like: You see the problems you have stopped seeing.
Build: Give the game to someone new and stay silent. Note where they stop, sigh, smile and give up.
Start with: 5 new players for each round
Take care: Trust what they do more than what they suggest.
Effort: minutes

### Slow it down and look
Feels like: Faults hide at full speed.
Build: Add frame-by-frame stepping and slow motion. Draw hitboxes, input times and the grounded state on screen.
Start with: 25% speed, single step
Take care: Remove or lock it before release.
Effort: minutes

### Compare by switching
Feels like: You learn which tricks matter in your game.
Build: Put each effect behind a switch and flip it while playing. Keep what you miss when it is gone.
Start with: Every effect
Take care: Judge after ten minutes. Everything feels better when it is new.
Effort: minutes

### Spend polish where the time goes
Feels like: The thing done a thousand times is the best thing in the game.
Build: Count how often each action happens per minute. Polish in that order.
Start with: Top 3 actions get half the polish time
Take care: Do not start with the intro movie.
Effort: minutes

### One feeling as the judge
Feels like: Every part pulls in the same direction.
Build: Write down the feeling in a few words. When a trick fights it, drop the trick.
Start with: One sentence
Take care: Juice on a quiet or frightening game can ruin it.
Effort: minutes

### Keep the happy accidents
Feels like: A bug becomes the best part.
Build: When testers do something strange and laugh, ask how to support it before you fix it.
Start with: Discuss before every fix
Take care: Accounts differ on how accidental the Street Fighter II cancels were. The lesson holds either way.
Effort: minutes
