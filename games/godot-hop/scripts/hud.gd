extends CanvasLayer

func _ready() -> void:
	Game.changed.connect(refresh)
	refresh()

func refresh() -> void:
	$Label.text = "Coins %d   Lives %d" % [Game.score, Game.lives]
