"""Fabrique les faux fichiers de Cohere pour les tests (quelques Ko au lieu de 437 Mo) : Nano (4 couches) et
« Précision max » (8 couches, fichiers en « -max »).

    pip install onnx numpy && python tests/fixtures/cohere/generer.py

Mêmes entrées et sorties que le vrai modèle. Quel que soit le son, il « entend » toujours :
  « Bonjour à tous. »  de 0,40 s à 1,44 s, puis  « On commence. »  de 1,60 s à 2,48 s.
"""
import json
from pathlib import Path

import numpy as np
from onnx import TensorProto as TP, checker, helper as h, numpy_helper as nh, save

HERE = Path(__file__).parent
SPECIAL = ['<|startofcontext|>', '<|startoftranscript|>', '<|pnc|>', '<|endoftext|>', '<|verbatim|>', '<|fr|>', '<|unklang|>']
PIECES = ['▁', '▁Bonjour', '▁à', '▁tous', '.', '▁On', '▁comm', 'ence']
VOCAB = {p: i for i, p in enumerate(SPECIAL + PIECES)}
SAYS = ['▁Bonjour', '▁à', '▁tous', '.', '▁On', '▁comm', 'ence', '.', '<|endoftext|>']
(HERE / 'tokenizer.json').write_text(json.dumps({
    'added_tokens': [{'id': VOCAB[s], 'content': s, 'special': True} for s in SPECIAL],
    'model': {'type': 'BPE', 'vocab': VOCAB, 'merges': []},
}, ensure_ascii=False))

# Vocabulaire des horaires : une lettre par numéro, « rien » = ▁
LETTERS = {c: i for i, c in enumerate('▁bonjuràtscme')}
(HERE / 'alignment.json').write_text(json.dumps({'model': {'type': 'BPE', 'vocab': LETTERS, 'merges': []}}, ensure_ascii=False))
frames = ['▁'] * 60
for word, at in (('bonjour', 5), ('à', 13), ('tous', 14), ('on', 20), ('commence', 22)):
    k = at
    for i, c in enumerate(word):
        if i and c == word[i - 1]:
            k += 1  # lettre doublée : une image vide entre les deux
        frames[k] = c
        k += 1
table = np.full((60, len(LETTERS)), -12.0, np.float32)
for t, c in enumerate(frames):
    table[t, LETTERS[c]] = -0.01

i64 = lambda name, v: nh.from_array(np.array(v, np.int64), name)


def model(nodes, inputs, outputs, consts, file):
    g = h.make_graph(nodes, 'faux', inputs, outputs, consts)
    m = h.make_model(g, opset_imports=[h.make_opsetid('', 17)], ir_version=8)
    checker.check_model(m)
    save(m, HERE / file)


def pair(count, suffix):
    layers = [f'{a}_{i}' for i in range(count) for a in 'kv']

    # Encodeur : une image de 80 ms pour 8 images de 10 ms ; les scores viennent de la table ci-dessus
    nodes = [
        h.make_node('Shape', ['input_features'], ['sh']),
        h.make_node('Gather', ['sh', 'un'], ['T']),
        h.make_node('Div', ['T', 'huit'], ['S']),
        h.make_node('Range', ['zero', 'S', 'pas'], ['r']),
        h.make_node('Min', ['r', 'max'], ['idx']),
        h.make_node('Gather', ['table', 'idx'], ['rows']),
        h.make_node('Unsqueeze', ['rows', 'axe0'], ['timestamp_logprobs']),
    ]
    nodes += [h.make_node('Identity', ['cross'], [f'cross_{n}']) for n in layers]
    model(nodes, [h.make_tensor_value_info('input_features', TP.FLOAT, [1, 'T', 128])],
          [h.make_tensor_value_info(f'cross_{n}', TP.FLOAT, [1, 8, 1, 128]) for n in layers] + [h.make_tensor_value_info('timestamp_logprobs', TP.FLOAT, [1, 'S', len(LETTERS)])],
          [i64('zero', 0), i64('un', 1), i64('pas', 1), i64('huit', 8), i64('max', 59), i64('axe0', [0]), nh.from_array(table, 'table'),
           nh.from_array(np.zeros((1, 8, 1, 128), np.float32), 'cross')], f'encoder{suffix}.onnx')

    # Décodeur : le morceau écrit ne dépend que du nombre de morceaux déjà lus (consigne : 6)
    script = np.zeros((40, len(VOCAB)), np.float32)
    for i in range(40):
        script[i, VOCAB[SAYS[min(max(i - 6, 0), len(SAYS) - 1)]]] = 12
    nodes = [
        h.make_node('Shape', ['input_ids'], ['sh']),
        h.make_node('Gather', ['sh', 'un1'], ['n']),
        h.make_node('Concat', ['dims0', 'n', 'dims1'], ['pad'], axis=0),
        h.make_node('ConstantOfShape', ['pad'], ['neuf']),
    ]
    nodes += [h.make_node('Concat', [f'past_{n}', 'neuf'], [f'present_{n}'], axis=2) for n in layers]
    nodes += [
        h.make_node('Shape', ['present_k_0'], ['ps']),
        h.make_node('Gather', ['ps', 'deux1'], ['total']),
        h.make_node('Min', ['total', 'max'], ['idx']),
        h.make_node('Gather', ['script', 'idx'], ['row']),
        h.make_node('Unsqueeze', ['row', 'axe0'], ['logits']),
    ]
    model(nodes, [h.make_tensor_value_info('input_ids', TP.INT64, [1, 'n'])]
          + [h.make_tensor_value_info(f'past_{n}', TP.FLOAT, [1, 4, 'P', 128]) for n in layers]
          + [h.make_tensor_value_info(f'cross_{n}', TP.FLOAT, [1, 8, 1, 128]) for n in layers],
          [h.make_tensor_value_info('logits', TP.FLOAT, [1, 1, len(VOCAB)])] + [h.make_tensor_value_info(f'present_{n}', TP.FLOAT, [1, 4, 'Q', 128]) for n in layers],
          [i64('un1', [1]), i64('deux1', [2]), i64('dims0', [1, 4]), i64('dims1', [128]), i64('max', [39]), i64('axe0', [0]), nh.from_array(script, 'script')], f'decoder{suffix}.onnx')


pair(4, '')
pair(8, '-max')
