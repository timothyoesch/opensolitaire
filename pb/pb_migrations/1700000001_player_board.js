/// <reference path="../pb_data/types.d.ts" />
// Each player's current board, shared live so finished players and spectators can watch.
migrate(
  (app) => {
    const players = app.findCollectionByNameOrId('players')
    players.fields.add(new JSONField({ name: 'board', maxSize: 20000 }))
    app.save(players)
  },
  (app) => {
    const players = app.findCollectionByNameOrId('players')
    players.fields.removeByName('board')
    app.save(players)
  },
)
