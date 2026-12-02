from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("accounts", "0005_email_change_code")]

    operations = [
        migrations.AlterField(
            model_name="user",
            name="phone",
            field=models.CharField(blank=True, max_length=15, null=True, unique=True),
        ),
    ]
