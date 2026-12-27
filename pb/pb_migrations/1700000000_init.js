/// <reference path="../pb_data/types.d.ts" />
// Schema: games (one per race) and players (one per participant).
// No accounts: game ids are unguessable, so access is open to whoever has the link.
migrate(
  (app) => {
    const games = new Collection({
      type: 'base',
      name: 'games',
      listRule: null, // no browsing all games
      viewRule: '',
      createRule: '',
      updateRule: '',
      deleteRule: null,
      fields: [
        { name: 'seed', type: 'number', onlyInt: true },
        { name: 'draw', type: 'number', onlyInt: true, min: 1, max: 3 },
        { name: 'max_redeals', type: 'number', onlyInt: true, min: -1 },
        { name: 'status', type: 'select', values: ['lobby', 'playing'], maxSelect: 1 },
        { name: 'started_at', type: 'date' },
        { name: 'next_game', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
    })
    app.save(games)

    const players = new Collection({
      type: 'base',
      name: 'players',
      listRule: '',
      viewRule: '',
      createRule: '',
      updateRule: '',
      deleteRule: null,
      fields: [
        { name: 'game', type: 'relation', collectionId: games.id, maxSelect: 1, cascadeDelete: true, required: true },
        { name: 'name', type: 'text', max: 24, required: true },
        { name: 'foundation', type: 'number', onlyInt: true, min: 0, max: 52 },
        { name: 'finished_at', type: 'date' },
        { name: 'gave_up', type: 'bool' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: ['CREATE INDEX idx_players_game ON players (game)'],
    })
    app.save(players)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId('players'))
    app.delete(app.findCollectionByNameOrId('games'))
  },
)
