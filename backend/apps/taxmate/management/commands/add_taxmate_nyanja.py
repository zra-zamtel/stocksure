from django.core.management.base import BaseCommand

from apps.taxmate.models import ReviewedAnswer

# Nyanja versions of the starter tax answers, approved by a Nyanja reader on
# 2026-12-03. They say the same as the English: no rates, limits or dates.
# Only the Nyanja field is set here; the English review and its reviewer are untouched.
APPROVED_NYANJA = {
    "What is turnover tax?": (
        "Msonkho wa kugulitsa ndi njira yosavuta yolipirira msonkho kwa mabizinesi ang'onoang'ono. "
        "Umawerengedwa kuchokera ku ndalama zonse zomwe mwagulitsa (kugulitsa kwanu) pa nthawi inayake, "
        "osati kuchokera ku phindu lanu. Peresenti, malire a kugulitsa ndi masiku olipira zimakhazikitsidwa "
        "ndi ZRA ndipo zimatha kusintha, choncho tsimikizirani zomwe zilipo tsopano ndi ZRA musanadalire "
        "nambala iliyonse."
    ),
    "Why should I keep records of my sales and expenses?": (
        "Zolemba zomveka zimasonyeza momwe bizinesi yanu ikuyendera, zimakuthandizani kumvetsetsa udindo wa "
        "msonkho womwe ukukukhudzani, ndipo zimakulolani kukonzekera msanga m'malo mofufuza manambala pafupi "
        "ndi tsiku lolipira. Zimathandizanso mukakambirana ndi banki kapena wogulitsa katundu za ngongole."
    ),
    "What is a TPIN?": (
        "TPIN imatanthauza Nambala Yozindikiritsa Wolipira Msonkho (Taxpayer Identification Number). ZRA "
        "imapereka nambalayi kukuzindikirani pa msonkho. Mumafunika kuti muzichita ndi ZRA, mwachitsanzo "
        "mukalembetsa msonkho, mukatumiza lipoti kapena mukalipira."
    ),
    "How do I register for tax and get a TPIN?": (
        "Nthawi zambiri mumalembetsa ndi ZRA, kudzera pa webusaiti yawo kapena paofesi ya ZRA, pogwiritsa "
        "ntchito zikalata zanu zodziwikiritsira ndi zambiri za bizinesi yanu. Zofunikira ndi masitepe zingasinthe, "
        "choncho tsimikizirani masitepe ndi zikalata zomwe zilipo ndi ZRA musanapite."
    ),
    "When is my tax due?": (
        "Masiku olipira amakhazikitsidwa ndi ZRA ndipo amadalira mtundu wa msonkho ndi momwe mwalembetsera. "
        "StockSure ikhoza kukukumbutsani tsiku lisanafike lomwe mwalowetsa, koma tsimikizirani tsiku lovomerezeka "
        "ndi ZRA nthawi zonse."
    ),
    "Is the StockSure estimate the amount I must pay?": (
        "Ayi. Nambala ya StockSure ndi kuyerekeza kochokera ku malonda omwe mwalemba, ndipo imawonetsedwa ndi "
        "malamulo ndi nthawi yomwe yagwiritsidwa ntchito. Imakuthandizani kukonzekera ndi kusunga ndalama. Si "
        "chigamulo chovomerezeka cha ZRA. Tsimikizirani zomwe mukuyenera kulipira ndi ZRA."
    ),
    "Why should I set money aside for tax?": (
        "Kusunga pang'ono nthawi zonse kumatanthauza kuti ndalama zidzakhala zokonzeka tsiku lolipira msonkho "
        "likafika, m'malo mopeza ndalama yaikulu mphindi yomaliza. Mu StockSure cholinga cha TaxPot chingakhale "
        "msonkho womwe mukuyerekeza kulipira, ndipo mungavomereze, kusintha kapena kudumpha kuchuluka kulikonse "
        "komwe kwalangizidwa. Mu chitsanzo ichi, chikwama ndi chongoyerekeza ndipo sichikhala ndi ndalama zenizeni."
    ),
    "What does verified mean in my ledger?": (
        "Kutsimikizika kumatanthauza kuti malonda adatsimikizidwa ndi malipiro a mobile money ofanana nawo, "
        "kapena ndi kuwerengera ndalama tsiku ndi tsiku popanda kusiyana. Zolembedwa ndi wogulitsa zikutanthauza "
        "kuti zidalembedwa ndi manja kapena sizinatsimikizidwebe. Zolemba zotsimikizika zimapangitsa kuyerekeza "
        "kwa msonkho kukhala kodalirika kwambiri."
    ),
}


class Command(BaseCommand):
    help = "Add the approved Nyanja text to the starter tax answers. Safe to run again."

    def handle(self, *args, **opts):
        changed = 0
        for question, text in APPROVED_NYANJA.items():
            answer = ReviewedAnswer.objects.filter(question=question).first()
            if answer is None:
                self.stdout.write(self.style.WARNING(f"Not found, skipped: {question}"))
                continue
            if answer.answer_ny == text:
                continue
            answer.answer_ny = text
            answer.save(update_fields=["answer_ny", "updated_at"])
            changed += 1
        self.stdout.write(self.style.SUCCESS(f"{changed} Nyanja answer(s) updated."))
