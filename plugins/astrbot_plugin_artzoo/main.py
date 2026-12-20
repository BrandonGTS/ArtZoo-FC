"""Astra bridge entry. No handlers or timers until the new adapter is configured."""

from astrbot.api.star import Context, Star, register


@register("astrbot_plugin_artzoo", "ArtZoo", "ArtZoo Astra（未配置）", "0.3.6")
class ArtZooPlugin(Star):
    def __init__(self, context: Context, config):
        super().__init__(context)
