const demoState = (() => {
  const folders = ['Sunday Services', 'General'];
  const names = ['Pre-Service', 'Welcome', 'Worship', 'Message', 'Rehearsal', 'Stage Check', 'Walk Out'];
  const colours = [[107,120,255],[255,193,139],[168,117,255],[255,212,172],[239,244,255],[255,245,227],[104,201,223]];
  const levels = [[55,55,45,45,80,80,30,30],[75,75,60,60,60,60,40,40],[50,50,75,75,70,70,60,60],[65,65,20,20,45,45,25,25],[85,85,30,30,70,70,40,40],[100,100,65,65,100,100,65,65],[35,35,0,0,35,35,55,55]];
  const positions = [[.21,.23],[.78,.23],[.36,.37],[.64,.37],[.13,.61],[.87,.61],[.27,.82],[.73,.82]];
  const scenes = names.map((name, i) => ({ id: String(i), name, folder: folders[Number(i > 3)], playable: true }));
  const held = new Map();
  let cue = 0;
  let master = 1;

  return function demoState(command) {
    if (command?.op === 'master') master = command.value / 100;
    if (command?.op === 'cue') cue = Number(command.sceneId);
    for (const id of command?.ids ?? []) {
      if (command.op === 'release') held.delete(id);
      else held.set(id, { ...held.get(id), [command.key ?? 'colour']: command.value ?? command.rgb });
    }
    return {
      revision: 1, master, folders, scenes, sceneId: String(cue), output: 'simulation',
      fixtures: positions.map(([x,y], i) => {
        const id = String(i + 1);
        const overrides = held.get(id) ?? {};
        const dimmer = overrides['dimmer:1'] ?? levels[cue][i];
        const colour = overrides.colour ?? colours[cue];
        const moving = i === 2 || i === 3;
        return {
          id, name: 'Fixture ' + id, position: {x,y}, held: held.has(id), colour,
          group: moving ? 'Moving Heads' : i >= 6 ? 'Floor Wash' : 'Stage Wash',
          levels: { 'dimmer:1': dimmer, ...(moving ? {
            'pan:1': overrides['pan:1'] ?? (cue === 2 ? 65 : 50),
            'tilt:1': overrides['tilt:1'] ?? (cue === 2 ? 35 : 50)
          } : {}) },
          footprint: {shape: moving ? 'Triangle' : 'Ellipse', falloff: 'Radial', x, y: Math.min(.86,y+.16),
            width: .34, height: .37, angle: 0, hotspotX: .5, hotspotY: .4, softness: .65 },
          footprintOutput: colour.map(value => Math.round(value * dimmer * master / 100))
        };
      })
    };
  }
})();
