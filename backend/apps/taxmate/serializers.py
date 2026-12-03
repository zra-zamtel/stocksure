from rest_framework import serializers


class AskSerializer(serializers.Serializer):
    question = serializers.CharField(max_length=500)
    language = serializers.ChoiceField(choices=["en", "ny"], default="en")
    history = serializers.ListField(
        child=serializers.DictField(), required=False, max_length=8, default=list
    )

    def validate_history(self, value):
        cleaned = []
        for item in value:
            role, content = item.get("role"), item.get("content")
            if role not in ("user", "assistant") or not isinstance(content, str):
                raise serializers.ValidationError("Each message needs a user or assistant role and text content.")
            cleaned.append({"role": role, "content": content[:1000]})
        return cleaned
