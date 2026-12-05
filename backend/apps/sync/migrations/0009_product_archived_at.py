from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("sync", "0008_db_defaults_for_new_columns"),
    ]

    operations = [
        migrations.AddField(
            model_name="product",
            name="archived_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
