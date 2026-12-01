from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0004_staff_must_change_pin"),
    ]

    operations = [
        migrations.AddField(
            model_name="emailcode",
            name="target_email",
            field=models.EmailField(blank=True, default="", max_length=254),
        ),
        migrations.AlterField(
            model_name="emailcode",
            name="purpose",
            field=models.CharField(
                choices=[
                    ("verify", "Verify email"),
                    ("password_reset", "Reset password"),
                    ("email_change", "Change email"),
                ],
                max_length=20,
            ),
        ),
    ]
